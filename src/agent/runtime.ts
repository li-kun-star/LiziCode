import { Agent, type AgentEvent, type StreamFn } from "@earendil-works/pi-agent-core";
import type { Model } from "@earendil-works/pi-ai";
import { PermissionManager } from "../permissions/manager.js";
import type { SessionManager } from "../session/manager.js";
import { ToolRegistry } from "../tools/registry.js";
import type { ContextManager, Summarizer } from "../context/manager.js";

/**
 * LiziCodeRuntime glues the Pi Agent loop to LiziCode's harness policies:
 *
 * - permission gate on every tool call (beforeToolCall)
 * - tool-result truncation (afterToolCall)
 * - auto-compaction of oversized context (transformContext)
 * - session persistence of finalized messages (subscribe)
 * LiziCodeRuntime 将 Pi Agent 循环与 LiziCode 的 harness 策略粘合起来：
 * - 对每次工具调用做权限闸门（beforeToolCall）
 * - 工具结果截断（afterToolCall）
 * - 超大上下文的自动 compaction（transformContext）
 * - 已确定消息的会话持久化（subscribe）
 */
export interface RuntimeOptions {
  projectRoot: string;
  systemPrompt: string;
  model: Model<any>;
  streamFn: StreamFn;
  tools: ToolRegistry;
  permissions: PermissionManager;
  contextManager: ContextManager;
  summarize: Summarizer;
  session?: SessionManager;
}

export class LiziCodeRuntime {
  readonly agent: Agent;

  constructor(public readonly options: RuntimeOptions) {
    this.agent = new Agent({
      streamFn: options.streamFn,
      initialState: {
        systemPrompt: options.systemPrompt,
        model: options.model,
        // "minimal" rather than "off": several hosted endpoints (e.g.
        // OpenRouter claude-haiku-4.5) reject requests that disable reasoning
        // outright, while models without thinking support ignore the hint.
        // 用 "minimal" 而非 "off"：一些托管端点（例如 OpenRouter 的
        // claude-haiku-4.5）会拒绝彻底关闭 reasoning 的请求，而不支持
        // thinking 的模型则会忽略该提示。
        thinkingLevel: "minimal",
        tools: options.tools.list(),
      },
      transformContext: options.contextManager.makeTransformContext(options.summarize),
      beforeToolCall: async ({ toolCall, args }) => {
        const decision = await options.permissions.check(
          toolCall.name,
          (args ?? {}) as Record<string, unknown>,
        );
        if (decision.action === "deny") {
          return { block: true, reason: `Permission denied: ${decision.reason}` };
        }
        return undefined;
      },
      afterToolCall: async (context) => options.contextManager.handleAfterToolCall(context),
    });

    if (options.session) {
      const session = options.session;
      this.agent.subscribe(async (event: AgentEvent) => {
        if (event.type === "message_end") {
          session.record(event.message);
        }
      });
    }
  }

  /** Send one user message and run the loop to completion. */
  /** 发送一条用户消息并运行循环直到完成。 */
  prompt(text: string): Promise<void> {
    return this.agent.prompt(text);
  }

  abort(): void {
    this.agent.abort();
  }

  /** Hot-swap the model (used by /model and --model). */
  /** 热切换模型（供 /model 和 --model 使用）。 */
  setModel(model: Model<any>): void {
    this.agent.state.model = model;
  }

  get busy(): boolean {
    return this.agent.state.isStreaming;
  }

  /**
   * Manual compaction (/compact): summarize older turns and replace the live
   * transcript with [summary, ...recent]. Returns a status line.
   * 手动 compaction（/compact）：摘要较早的对话轮次，并用
   * [摘要, ...最近消息] 替换当前 transcript。返回一行状态文本。
   */
  async compactNow(): Promise<string> {
    const messages = [...this.agent.state.messages];
    if (messages.length === 0) return "Nothing to compact yet.";
    const before = this.options.contextManager.estimate(messages);
    const compacted = await this.options.contextManager.compact(messages, this.options.summarize);
    if (compacted.length === messages.length) return "Nothing compactable (recent conversation is protected).";
    this.agent.state.messages.splice(0, this.agent.state.messages.length, ...compacted);
    return `Compacted: ${messages.length} → ${compacted.length} messages (~${before} → ~${this.options.contextManager.estimate(compacted)} tokens est.)`;
  }

  waitForIdle(): Promise<void> {
    return this.agent.waitForIdle();
  }
}

import type {
  AfterToolCallContext,
  AfterToolCallResult,
  AgentMessage,
} from "@earendil-works/pi-agent-core";
import type { TextContent } from "@earendil-works/pi-ai";
import {
  buildTranscriptText,
  compactSummaryMessage,
  estimateTokens,
  splitForCompact,
} from "./compact.js";
import { saveArtifact, truncateMiddle } from "./tool-results.js";

/**
 * ContextManager owns the two context-policy hooks the runtime installs:
 *
 * - afterToolCall: cap every tool result in the transcript (full output is
 *   preserved as an artifact file).
 * - transformContext: when the estimated context exceeds the budget, older
 *   turns are replaced by an LLM-generated summary before the next request.
 *
 * ContextManager 持有运行时安装的两个上下文策略钩子：
 * - afterToolCall：限制对话记录中每条工具结果的大小（完整输出保存为 artifact 文件）。
 * - transformContext：当估算的上下文超出预算时，在下一次请求前用 LLM 生成的摘要替换较旧的轮次。
 */

export interface Summarizer {
  (transcript: string, signal?: AbortSignal): Promise<string>;
}

export interface ContextManagerOptions {
  maxToolResultChars: number;
  /**
   * Auto-compact above this many estimated tokens; 0 disables auto mode.
   * 估算 token 数超过此值时自动 compaction；0 表示禁用自动模式。
   */
  compactAboveTokens: number;
  keepRecentMessages: number;
  artifactsDir?: string;
}

export class ContextManager {
  constructor(private readonly options: ContextManagerOptions) {}

  /**
   * Agent.afterToolCall hook: enforce the per-result size budget.
   * Agent.afterToolCall 钩子：强制执行单条结果的大小预算。
   */
  handleAfterToolCall(context: AfterToolCallContext): AfterToolCallResult | undefined {
    const result = context.result;
    let droppedTotal = 0;
    const content = result.content.map((part) => {
      if (part.type !== "text") return part;
      const truncated = truncateMiddle(part.text, this.options.maxToolResultChars);
      if (truncated.droppedChars === 0) return part;
      droppedTotal += truncated.droppedChars;

      if (this.options.artifactsDir) {
        try {
          const full = (part as TextContent).text;
          const artifact = saveArtifact(this.options.artifactsDir, context.toolCall.name, full);
          return {
            type: "text" as const,
            text: `${truncated.text}\n[full output saved to ${artifact}]`,
          };
        } catch {
          // Artifact persistence is best-effort; truncation still applies.
          // artifact 持久化是尽力而为的；截断仍然生效。
        }
      }
      return { type: "text" as const, text: truncated.text };
    });

    if (droppedTotal === 0) return undefined;
    return {
      content,
      details: result.details,
      isError: context.isError,
    };
  }

  estimate(messages: readonly AgentMessage[]): number {
    return estimateTokens(messages);
  }

  shouldAutoCompact(messages: readonly AgentMessage[]): boolean {
    if (this.options.compactAboveTokens <= 0) return false;
    return this.estimate(messages) > this.options.compactAboveTokens;
  }

  /**
   * Compact a transcript into [summary message, ...recent].
   * Returns the input unchanged when there is nothing safely compactable.
   * 将对话记录压缩为 [摘要消息, ...最近消息]。
   * 没有可安全压缩的内容时，原样返回输入。
   */
  async compact(
    messages: readonly AgentMessage[],
    summarize: Summarizer,
    signal?: AbortSignal,
  ): Promise<AgentMessage[]> {
    const split = splitForCompact([...messages], this.options.keepRecentMessages);
    if (split.old.length === 0) return [...messages];
    const summaryText = await summarize(buildTranscriptText(split.old), signal);
    return [compactSummaryMessage(summaryText), ...split.recent];
  }

  makeTransformContext(summarize: Summarizer) {
    return async (
      messages: AgentMessage[],
      signal?: AbortSignal,
    ): Promise<AgentMessage[]> => {
      if (!this.shouldAutoCompact(messages)) return messages;
      return this.compact(messages, summarize, signal);
    };
  }
}

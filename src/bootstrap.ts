import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { Model } from "@earendil-works/pi-ai";
import { LiziCodeRuntime } from "./agent/runtime.js";
import { buildSystemPrompt } from "./agent/prompt.js";
import type { Summarizer } from "./context/manager.js";
import { ContextManager } from "./context/manager.js";
import { SubAgentManager } from "./agents/manager.js";
import { createSubAgentTools } from "./agents/tools.js";
import { SessionManager } from "./session/manager.js";
import { PermissionManager } from "./permissions/manager.js";
import { SkillRegistry, createLoadSkillTool } from "./skills/registry.js";
import {
  createBashTool,
  createEditTool,
  createFindTool,
  createGrepTool,
  createLsTool,
  createReadTool,
  createWriteTool,
} from "./tools/index.js";
import { ToolRegistry } from "./tools/registry.js";
import type { McpServerConfig, LiziCodeConfig } from "./config/schema.js";
import { McpManager } from "./mcp/manager.js";
import { registerMcpTools } from "./mcp/adapter.js";
import { ModelRegistry, type ModelRef } from "./model/registry.js";
import { sessionsDir } from "./config/loader.js";

const COMPACTION_SYSTEM_PROMPT =
  "You summarize coding-agent conversations. Produce a dense handoff note: the user's goal, " +
  "what was tried, files modified (with paths), current state, test/build results, and exact next steps. " +
  "Keep code identifiers verbatim. No prose padding.";

/**
 * bootstrapHarness assembles the whole product around the Pi Agent loop:
 * tools, permissions, context policy, session persistence, skills, MCP and
 * sub-agents. Both the TUI and the non-interactive mode build on this.
 * bootstrapHarness 围绕 Pi Agent 循环组装整个产品：工具、权限、上下文策略、
 * 会话持久化、skills、MCP 和 sub-agents。TUI 和非交互模式都构建于此之上。
 */
export interface BootstrapOptions {
  projectRoot: string;
  config: LiziCodeConfig;
  /** CLI/config resolved model reference. */
  /** 由 CLI/配置解析出的模型引用。 */
  modelRef?: ModelRef;
  mock?: boolean;
  session?: { mode: "new" } | { mode: "attach"; id: string };
}

export interface Harness {
  projectRoot: string;
  config: LiziCodeConfig;
  models: ModelRegistry;
  model: Model<any>;
  permissions: PermissionManager;
  contextManager: ContextManager;
  runtime: LiziCodeRuntime;
  tools: ToolRegistry;
  session?: SessionManager;
  skills: SkillRegistry;
  mcp?: McpManager;
  subAgents?: SubAgentManager;
  shutdown(): Promise<void>;
}

export async function bootstrapHarness(options: BootstrapOptions): Promise<Harness> {
  const { projectRoot, config } = options;

  const models = new ModelRegistry();
  // Sensible default: full 32k+ model limits trip prepaid-credit preflight
  // checks (OpenRouter 402). Override via config.maxOutputTokens.
  // 合理的默认值：完整的 32k+ 模型上限会触发预付费额度预检（OpenRouter 402）。
  // 可通过 config.maxOutputTokens 覆盖。
  models.setMaxOutputTokens(config.maxOutputTokens ?? 16384);
  const wantMock = options.mock === true || process.env.LIZICODE_MODEL === "mock";
  if (wantMock || (!options.modelRef && !config.provider && !config.model && process.env.LIZICODE_MODEL === "mock")) {
    models.enableMock();
  }
  const modelRef: ModelRef = {
    provider: options.modelRef?.provider ?? config.provider,
    model: options.modelRef?.model ?? config.model,
  };
  const model = await models.resolve(modelRef);

  // Permissions
  // 权限
  const permissions = new PermissionManager({
    mode: config.permissionMode ?? "ask",
    projectRoot,
  });

  // Context policy
  // 上下文策略
  const contextLimit = typeof model.contextWindow === "number" ? model.contextWindow : undefined;
  const contextManager = new ContextManager({
    maxToolResultChars: config.context?.maxToolResultChars ?? 30_000,
    compactAboveTokens:
      config.context?.compactAboveTokens ??
      (contextLimit ? Math.floor(contextLimit * 0.8) : 100_000),
    keepRecentMessages: config.context?.keepRecentMessages ?? 12,
    artifactsDir: path.join(sessionsDir(), "artifacts"),
  });

  // Skills (progressive disclosure: only summaries enter the prompt)
  // Skills（渐进式披露：只有摘要进入 prompt）
  const skills = new SkillRegistry();
  skills.discover(projectRoot);

  // Sessions
  // 会话
  let session: SessionManager | undefined;
  if (options.session) {
    session = new SessionManager(sessionsDir());
    if (options.session.mode === "new") {
      session.start(projectRoot, `${model.provider}/${model.id}`);
    } else {
      session.attach(options.session.id, projectRoot, `${model.provider}/${model.id}`);
    }
  }

  // Tools
  // 工具
  const tools = new ToolRegistry();
  for (const factory of [
    createReadTool,
    createWriteTool,
    createEditTool,
    createBashTool,
    createGrepTool,
    createFindTool,
    createLsTool,
  ] as ((root: string) => AgentTool)[]) {
    tools.register(factory(projectRoot));
  }
  tools.register(createLoadSkillTool(skills));

  // Sub-agents (workers are read-only)
  // Sub-agents（worker 是只读的）
  const workerTools: AgentTool[] = [
    createReadTool(projectRoot),
    createGrepTool(projectRoot),
    createFindTool(projectRoot),
    createLsTool(projectRoot),
  ];
  const subAgents = new SubAgentManager({
    projectRoot,
    model,
    streamFn: models.streamFn,
    workerTools,
    maxConcurrent: 3,
  });
  for (const tool of createSubAgentTools(subAgents)) tools.register(tool);

  // MCP servers (failures recorded, never fatal)
  // MCP 服务器（失败会被记录，绝不致命）
  let mcp: McpManager | undefined;
  const mcpServers = (config.mcpServers ?? {}) as Record<string, McpServerConfig>;
  if (Object.keys(mcpServers).length > 0) {
    mcp = new McpManager(mcpServers);
    await mcp.startAll();
    registerMcpTools(tools, mcp);
  }

  // System prompt with project memory (LIZI.md, compatible fallbacks)
  // 带项目记忆（LIZI.md 及兼容替代文件）的 system prompt
  const memory = readProjectMemory(projectRoot);
  const systemPrompt = buildSystemPrompt({
    projectRoot,
    platform: `${os.platform()} ${os.arch()} · node ${process.version}`,
    memory,
    skills: skills.summary(),
  });

  const summarize = makeDefaultSummarizer(models, model);

  const runtime = new LiziCodeRuntime({
    projectRoot,
    systemPrompt,
    model,
    streamFn: models.streamFn,
    tools,
    permissions,
    contextManager,
    summarize,
    session,
  });

  // Resume an attached session into the live transcript.
  // 将附加（attach）的会话恢复到当前 transcript 中。
  if (session && options.session?.mode === "attach") {
    const loaded = session.load(options.session.id);
    if (loaded) {
      runtime.agent.state.messages.splice(0, runtime.agent.state.messages.length, ...loaded.messages);
    }
  }

  return {
    projectRoot,
    config,
    models,
    model,
    permissions,
    contextManager,
    runtime,
    tools,
    session,
    skills,
    mcp,
    subAgents,
    async shutdown() {
      await mcp?.shutdown();
      await subAgents.shutdown();
    },
  };
}

/** Project memory: LIZI.md is the standard; AGENTS.md/CLAUDE.md are compatible extras. */
/** 项目记忆：LIZI.md 是标准；AGENTS.md/CLAUDE.md 是兼容的补充。 */
function readProjectMemory(projectRoot: string): string | undefined {
  const parts: string[] = [];
  for (const name of ["LIZI.md", "AGENTS.md", "CLAUDE.md"]) {
    try {
      const text = fs.readFileSync(path.join(projectRoot, name), "utf8").trim();
      if (text.length > 0) parts.push(`### ${name}\n\n${text}`);
    } catch {
      // file absent: skip
      // 文件不存在：跳过
    }
  }
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

/** Default compaction summarizer: one plain LLM call via pi-ai Models. */
/** 默认的 compaction 摘要器：通过 pi-ai Models 发起一次普通 LLM 调用。 */
function makeDefaultSummarizer(models: ModelRegistry, model: Model<any>): Summarizer {
  return async (transcript, signal) => {
    try {
      const message = await models.models.completeSimple(
        model,
        {
          systemPrompt: COMPACTION_SYSTEM_PROMPT,
          messages: [{ role: "user", content: transcript, timestamp: Date.now() }],
        },
        { signal },
      );
      const text = message.content
        .map((part) => (part.type === "text" ? part.text : ""))
        .filter(Boolean)
        .join("\n")
        .trim();
      return text.length > 0 ? text : "(empty summary)";
    } catch (error) {
      return `(summary failed: ${(error as Error).message})`;
    }
  };
}

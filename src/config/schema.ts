import { z } from "zod";

/**
 * MCP server definition: LiziCode v1 supports stdio servers only.
 * The child process speaks JSON-RPC over stdin/stdout.
 * MCP 服务器定义：LiziCode v1 仅支持 stdio 服务器。
 * 子进程通过 stdin/stdout 使用 JSON-RPC 通信。
 */
export const mcpServerSchema = z.object({
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string()).optional(),
  cwd: z.string().optional(),
  /** Seconds to wait for initialize before marking the server failed. */
  /** 将服务器标记为失败前，等待 initialize 的秒数。 */
  timeoutMs: z.number().int().positive().max(120000).optional(),
});

export const configSchema = z.object({
  provider: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  /** Cap on per-request output tokens (helps with prepaid credit limits). */
  /** 单次请求输出 token 的上限（有助于应对预付费额度限制）。 */
  maxOutputTokens: z.number().int().positive().max(200000).optional(),
  /** "ask" shows the permission dialog; "auto" approves everything (tests/CI). */
  /** "ask" 显示权限确认对话框；"auto" 批准一切（用于测试/CI）。 */
  permissionMode: z.enum(["ask", "auto"]).optional(),
  context: z
    .object({
      /** Soft budget in estimated tokens before auto-compaction kicks in. */
      /** 触发自动 compaction 前的估算 token 软预算。 */
      compactAboveTokens: z.number().int().positive().optional(),
      /** Number of recent messages (plus their tool results) compaction always keeps verbatim. */
      /** compaction 始终原样保留的最近消息（及其工具结果）数量。 */
      keepRecentMessages: z.number().int().min(2).optional(),
      /** Max characters for a single tool result kept in the transcript. */
      /** transcript 中单条工具结果保留的最大字符数。 */
      maxToolResultChars: z.number().int().positive().optional(),
    })
    .optional(),
  mcpServers: z.record(mcpServerSchema).optional(),
});

export type McpServerConfig = z.infer<typeof mcpServerSchema>;
export type LiziCodeConfig = z.infer<typeof configSchema>;

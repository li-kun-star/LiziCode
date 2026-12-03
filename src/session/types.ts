import type { AgentMessage } from "@earendil-works/pi-agent-core";

/**
 * First line of every session file.
 * 每个会话文件的第一行。
 */
export interface SessionHeader {
  type: "session";
  id: string;
  cwd: string;
  createdAt: string;
  /**
   * Display ref of the model used, e.g. "anthropic/claude-sonnet-4".
   * 所用模型的显示名称，例如 "anthropic/claude-sonnet-4"。
   */
  model: string;
  /**
   * First user prompt snippet, for /sessions listing.
   * 第一条用户提示的片段，用于 /sessions 列表展示。
   */
  title?: string;
}

export type SessionRecord =
  | SessionHeader
  | { type: "message"; message: AgentMessage };

export interface SessionSummary {
  id: string;
  createdAt: string;
  modifiedAt: string;
  cwd: string;
  model: string;
  title?: string;
  messageCount: number;
}

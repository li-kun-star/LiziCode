import type { AgentMessage } from "@earendil-works/pi-agent-core";

/**
 * Conversation compaction: replace the oldest turns with one summary message
 * while protecting the most recent messages verbatim (current task, latest
 * tool calls/errors/edits stay in context).
 * 对话压缩（compaction）：用一条摘要消息替换最旧的对话轮次，
 * 同时原样保留最近的消息（当前任务、最新的工具调用/错误/编辑保留在上下文中）。
 */

export interface CompactSplit {
  /**
   * Messages replaced by the summary. Empty when nothing can be compacted.
   * 被摘要替换的消息。没有可压缩内容时为空。
   */
  old: AgentMessage[];
  /**
   * Messages kept verbatim.
   * 原样保留的消息。
   */
  recent: AgentMessage[];
  /**
   * Index into the original array where `recent` starts.
   * `recent` 在原数组中的起始索引。
   */
  cutIndex: number;
}

const MAX_CHARS_PER_MESSAGE = 4000;

/**
 * Choose a cut point on a user-message boundary so no assistant message is
 * separated from its tool results, keeping at least `keepRecent` messages.
 * 在用户消息边界上选择切割点，使 assistant 消息不会与其工具结果分离，
 * 并至少保留 `keepRecent` 条消息。
 */
export function splitForCompact(messages: AgentMessage[], keepRecent: number): CompactSplit {
  const maxCut = Math.max(0, messages.length - keepRecent);
  let cutIndex = -1;
  for (let index = maxCut; index >= 0; index--) {
    const candidate = messages[index];
    if (candidate && candidate.role === "user") {
      cutIndex = index;
      break;
    }
  }
  if (cutIndex <= 0) {
    return { old: [], recent: messages, cutIndex: messages.length };
  }
  return { old: messages.slice(0, cutIndex), recent: messages.slice(cutIndex), cutIndex };
}

function renderMessage(message: AgentMessage): string {
  const clip = (text: string) =>
    text.length > MAX_CHARS_PER_MESSAGE ? `${text.slice(0, MAX_CHARS_PER_MESSAGE)}\n[…clipped…]` : text;
  if (message.role === "user") {
    const content =
      typeof message.content === "string"
        ? message.content
        : message.content.map((part) => (part.type === "image" ? "[image]" : part.text)).join("\n");
    return `[USER]\n${clip(content)}`;
  }
  if (message.role === "assistant") {
    const parts = message.content.map((part) => {
      if (part.type === "text") return part.text;
      if (part.type === "thinking") return "";
      return `[tool call: ${part.name}(${JSON.stringify(part.arguments).slice(0, 300)})]`;
    });
    return `[ASSISTANT]\n${clip(parts.filter((text) => text.length > 0).join("\n"))}`;
  }
  if (message.role === "toolResult") {
    return `[TOOL RESULT for ${message.toolName}${message.isError ? " (error)" : ""}]\n${clip(
      message.content.map((part) => (part.type === "image" ? "[image]" : part.text)).join("\n"),
    )}`;
  }
  return `[${String(message.role).toUpperCase()}] ${clip(JSON.stringify(message))}`;
}

/**
 * Flat transcript rendering used as summarizer input.
 * 用作摘要器输入的扁平化对话记录渲染。
 */
export function buildTranscriptText(messages: readonly AgentMessage[]): string {
  return messages.map(renderMessage).join("\n\n");
}

export function compactSummaryMessage(summaryText: string): AgentMessage {
  return {
    role: "user",
    content:
      `<conversation-summary>\n${summaryText.trim()}\n</conversation-summary>\n\n` +
      `Earlier conversation was summarized above. Continue from the current state.`,
    timestamp: Date.now(),
  };
}

/**
 * Rough token estimate: ~4 chars per token. Provider usage, when available,
 * is more accurate but this works offline and deterministically.
 * 粗略的 token 估算：约 4 个字符 1 个 token。服务商提供的用量数据（如有）
 * 更准确，但此方式可离线、确定性地工作。
 */
export function estimateTokens(messages: readonly AgentMessage[]): number {
  let chars = 0;
  for (const message of messages) {
    chars += JSON.stringify(message).length;
  }
  return Math.ceil(chars / 4);
}

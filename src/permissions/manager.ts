import { evaluateRules } from "./rules.js";

/**
 * The permission layer every tool execution passes through.
 *
 * Flow: static rules → remembered "always allow" patterns → mode.
 * In "auto" mode everything except hard DENY rules is approved without
 * prompting (used by tests/CI via LIZICODE_PERMISSION_MODE=auto).
 * In "ask" mode the host supplies a prompt callback (TUI dialog or CLI
 * fallback); a missing callback denies safely instead of crashing.
 *
 * 每次工具执行都要经过的权限层。流程：静态规则 → 记住的"始终允许"模式 → 当前模式。
 * 在 "auto" 模式下，除硬性 DENY 规则外的一切都会不经询问直接批准
 * （测试/CI 通过 LIZICODE_PERMISSION_MODE=auto 使用）。在 "ask" 模式下，
 * 由宿主提供询问回调（TUI 对话框或 CLI 回退）；缺少回调时会安全地拒绝而不是崩溃。
 */

export interface PermissionRequestView {
  toolName: string;
  /**
   * One-line human summary, e.g. the shell command or target path.
   * 一行的人类可读摘要，例如 shell 命令或目标路径。
   */
  title: string;
  /**
   * Multi-line detail shown in the dialog body.
   * 显示在对话框正文中的多行详情。
   */
  detail?: string;
  reason: string;
}

/**
 * The user's answer from a dialog.
 * 用户在对话框中给出的答复。
 */
export type PromptOutcome = "once" | "always" | "deny";

export type PromptFn = (request: PermissionRequestView) => Promise<PromptOutcome>;

export type Decision =
  | { action: "allow"; reason: string }
  | { action: "deny"; reason: string };

interface ManagerOptions {
  mode: "ask" | "auto";
  projectRoot: string;
  prompt?: PromptFn;
}

/**
 * Session-scoped "always allow this pattern" memory.
 * 会话级"始终允许此模式"的记忆。
 */
interface AllowPattern {
  toolName: string;
  /**
   * Prefix match against the rendered request title (lowercase).
   * 与渲染后的请求标题（小写）做前缀匹配。
   */
  titlePrefix: string;
}

export class PermissionManager {
  private readonly patterns: AllowPattern[] = [];

  constructor(private options: ManagerOptions) {}

  get mode(): "ask" | "auto" {
    return this.options.mode;
  }

  setMode(mode: "ask" | "auto"): void {
    this.options.mode = mode;
  }

  setPrompt(prompt: PromptFn): void {
    this.options.prompt = prompt;
  }

  /**
   * Remember an approval pattern, e.g. bash commands starting with "npm install".
   * 记住一个批准模式，例如以 "npm install" 开头的 bash 命令。
   */
  rememberAlways(toolName: string, titlePrefix: string): void {
    this.patterns.push({
      toolName,
      titlePrefix: titlePrefix.trim().toLowerCase(),
    });
  }

  listPatterns(): readonly AllowPattern[] {
    return this.patterns;
  }

  private matchesRemembered(toolName: string, title: string): boolean {
    const normalized = title.trim().toLowerCase();
    return this.patterns.some(
      (pattern) =>
        pattern.toolName === toolName &&
        (normalized === pattern.titlePrefix || normalized.startsWith(`${pattern.titlePrefix} `)),
    );
  }

  async check(toolName: string, input: Record<string, unknown>): Promise<Decision> {
    const verdict = evaluateRules({ toolName, input, projectRoot: this.options.projectRoot });

    if (verdict.action === "deny") {
      return { action: "deny", reason: verdict.reason };
    }

    const title = renderTitle(toolName, input);

    if (verdict.action === "allow") {
      return { action: "allow", reason: verdict.reason };
    }

    // ASK verdicts:
    // ASK 判定：
    if (this.matchesRemembered(toolName, title)) {
      return { action: "allow", reason: "allowed by remembered pattern" };
    }
    if (this.options.mode === "auto") {
      return { action: "allow", reason: `auto-approved (${verdict.reason})` };
    }

    const prompt = this.options.prompt;
    if (!prompt) {
      return { action: "deny", reason: `no permission prompt available: ${verdict.reason}` };
    }
    let outcome: PromptOutcome;
    try {
      outcome = await prompt({ toolName, title, detail: renderDetail(input), reason: verdict.reason });
    } catch (error) {
      return { action: "deny", reason: `permission prompt failed: ${(error as Error).message}` };
    }
    if (outcome === "always") {
      // Remember the command family ("npm install"), not one exact invocation,
      // so similar future requests skip the dialog.
      // 记住命令家族（"npm install"），而不是某一次确切调用，
      // 这样将来类似的请求可以跳过对话框。
      this.rememberAlways(toolName, derivePatternPrefix(toolName, title));
      return { action: "allow", reason: "allowed always (remembered)" };
    }
    if (outcome === "once") {
      return { action: "allow", reason: "allowed once" };
    }
    return { action: "deny", reason: "denied by user" };
  }
}

function renderTitle(toolName: string, input: Record<string, unknown>): string {
  switch (toolName) {
    case "bash":
      return String(input.command ?? "");
    case "read":
    case "write":
    case "edit":
    case "grep":
    case "find":
    case "ls":
      return `${toolName} ${String(input.path ?? "")}`.trim();
    default:
      return `${toolName} ${JSON.stringify(input)}`;
  }
}

/**
 * Reduce a request to its approval family: first two words for bash, else the tool name + head token.
 * 将请求归约为其批准家族：bash 取前两个词，其他工具取工具名 + 首个参数词。
 */
function derivePatternPrefix(toolName: string, title: string): string {
  const words = title.trim().split(/\s+/);
  if (toolName === "bash") return words.slice(0, 2).join(" ");
  return `${toolName} ${words[1] ?? ""}`.trim();
}

function renderDetail(input: Record<string, unknown>): string | undefined {
  if (typeof input.oldText === "string" && typeof input.newText === "string") {
    return `replace:\n${clip(input.oldText)}\nwith:\n${clip(input.newText)}`;
  }
  if (typeof input.content === "string") {
    return clip(input.content);
  }
  return undefined;
}

function clip(text: string, max = 400): string {
  return text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more chars)` : text;
}

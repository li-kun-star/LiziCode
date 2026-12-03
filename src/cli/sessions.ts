import type { CliArgs } from "./args.js";
import { SessionManager } from "../session/manager.js";
import type { SessionSummary } from "../session/types.js";
import { sessionsDir } from "../config/loader.js";

/**
 * Session option resolution for CLI entry points.
 *
 * Lifecycle:
 *   lizicode                → new session (always)
 *   lizicode --continue     → newest session whose stored cwd matches
 *   lizicode --session <id> → that exact session
 *
 * `--continue` never resumes another project's session; when nothing matches
 * it falls back to a fresh one with a note instead of failing the launch.
 *
 * CLI 入口的 session 选项解析。
 * `--continue` 绝不会恢复其他项目的 session；当没有匹配项时，
 * 会提示并回退为新建 session，而不是让启动失败。
 */
export type SessionOption = { mode: "new" } | { mode: "attach"; id: string };

export function pickLatestSessionForCwd(
  manager: SessionManager,
  cwd: string,
): SessionSummary | undefined {
  return manager.list().find((session) => session.cwd === cwd);
}

export function resolveInteractiveSession(
  args: Pick<CliArgs, "continueLast" | "sessionId">,
  cwd: string,
  stderr: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
): SessionOption {
  if (args.continueLast) {
    const latest = pickLatestSessionForCwd(new SessionManager(sessionsDir()), cwd);
    if (!latest) {
      stderr("lizicode: no previous session to continue — starting a fresh one.");
      return { mode: "new" };
    }
    return { mode: "attach", id: latest.id };
  }
  if (args.sessionId) {
    return { mode: "attach", id: args.sessionId };
  }
  // Plain interactive launch owns a live session from the first message.
  // 普通的交互式启动从第一条消息起就持有一个活跃的 session。
  return { mode: "new" };
}

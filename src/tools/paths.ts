import fs from "node:fs";
import path from "node:path";
import { resolveToolPath } from "../permissions/rules.js";

/**
 * Workspace path guard.
 *
 * Lexical checks (`path.resolve` + `path.relative`) cannot see through
 * symlinks, so a project-relative path like `link -> /etc/hosts` passes them
 * while actually touching files outside the workspace. This guard
 * canonicalizes both sides before comparing:
 *
 *   lexical path → absolute → realpath of existing target (or of the nearest
 *   existing ancestor) → compare against realpath of the project root.
 *
 * This is a path guard, not an OS sandbox: bash commands can still touch
 * anything the user's shell can. The permission layer approves those.
 * 工作区路径守卫。
 *
 * 纯词法检查（`path.resolve` + `path.relative`）无法看穿符号链接，
 * 因此像 `link -> /etc/hosts` 这样的项目内相对路径能通过词法检查，
 * 实际上却会访问工作区之外的文件。本守卫在比较前先将两侧都规范化：
 *
 *   词法路径 → 绝对路径 → 已存在目标（或最近的已存在祖先）的 realpath
 *   → 与项目根目录的 realpath 比较。
 *
 * 这只是路径守卫，不是操作系统级沙箱：bash 命令仍然可以访问
 * 用户 shell 能访问的任何内容，那些由权限层负责审批。
 */
export class PathOutsideProjectError extends Error {
  constructor(display: string) {
    super(`Path resolves outside project directory: ${display}`);
    this.name = "PathOutsideProjectError";
  }
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/**
 * Nearest existing ancestor of `absolute`, canonicalized.
 * 返回 `absolute` 最近的已存在祖先（已规范化）。
 */
function nearestExistingReal(absolute: string): { real: string; suffix: string } {
  let current = absolute;
  for (;;) {
    try {
      return { real: fs.realpathSync(current), suffix: path.relative(current, absolute) };
    } catch {
      const parent = path.dirname(current);
      if (parent === current) throw new Error(`Unresolvable path: ${absolute}`);
      current = parent;
    }
  }
}

/**
 * Resolve a user-supplied path and enforce the real workspace boundary.
 * Returns an absolute (lexical) path that is safe to hand to node:fs:
 * every component that already exists resolves inside the canonical project
 * root, so new files can only be created under such components.
 * 解析用户提供的路径并强制检查真实的工作区边界。
 * 返回可直接交给 node:fs 使用的绝对（词法）路径：
 * 路径中每个已存在的组成部分都解析在规范的项目根目录之内，
 * 因此新文件只能在这些组成部分之下创建。
 */
export function resolveWorkspacePath(projectRoot: string, raw: string | undefined): string {
  const { absolute } = resolveToolPath(projectRoot, raw);
  const realRoot = fs.realpathSync(projectRoot);

  // Existing entries: compare their true location through symlinks.
  // 已存在的条目：穿透符号链接比较其真实位置。
  try {
    const realTarget = fs.realpathSync(absolute);
    if (!isInside(realRoot, realTarget)) {
      throw new PathOutsideProjectError(displayRaw(projectRoot, raw));
    }
    return absolute;
  } catch (error) {
    if (error instanceof PathOutsideProjectError) throw error;
    // fall through: path does not exist (yet)
    // 继续往下：路径（尚）不存在
  }

  // Broken symlink pointing nowhere: reject explicitly — creating through it
  // would follow the link outside the workspace.
  // 指向不存在目标的悬空符号链接：显式拒绝——通过它创建文件
  // 会顺着链接写到工作区之外。
  let stat: fs.Stats | undefined;
  try {
    stat = fs.lstatSync(absolute);
  } catch {
    // genuinely absent
    // 确实不存在
  }
  if (stat?.isSymbolicLink()) {
    throw new Error(
      `Path resolves outside project directory: ${displayRaw(projectRoot, raw)} (broken symlink target does not exist)`,
    );
  }

  // New file/directory: every existing ancestor must live in the workspace,
  // which rules out symlinked directories pointing elsewhere.
  // 新文件/目录：每个已存在的祖先都必须位于工作区内，
  // 这排除了指向别处的符号链接目录。
  const { real } = nearestExistingReal(absolute);
  if (!isInside(realRoot, real)) {
    throw new PathOutsideProjectError(displayRaw(projectRoot, raw));
  }
  return absolute;
}

function displayRaw(projectRoot: string, raw: string | undefined): string {
  if (!raw || raw.length === 0) return ".";
  const { absolute } = resolveToolPath(projectRoot, raw);
  const relative = path.relative(projectRoot, absolute);
  return relative.length === 0 ? "." : relative.split(path.sep).join("/");
}

/**
 * Relative display path (what the model should use in later calls).
 * 相对展示路径（模型在后续调用中应使用的形式）。
 */
export function displayPath(projectRoot: string, absolute: string): string {
  const relative = path.relative(projectRoot, absolute);
  return relative.length === 0 ? "." : relative.split(path.sep).join("/");
}

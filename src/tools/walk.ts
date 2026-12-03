import { readdir } from "node:fs/promises";
import path from "node:path";

/**
 * Directories never worth searching for source code.
 * 永远不值得在其中搜索源代码的目录。
 */
const SKIP_DIRS = new Set([
  "node_modules", "dist", "build", "out", "coverage",
  ".tmp", ".next", ".cache", "__pycache__", ".venv", "venv",
]);

export interface WalkEntry {
  absolute: string;
  relative: string;
}

/**
 * Recursively walk a directory yielding files (not dirs).
 * Skips dependency/build and hidden directories; symlinks are not followed.
 * 递归遍历目录，产出文件（不含目录）。
 * 跳过依赖/构建目录和隐藏目录；不跟随符号链接。
 */
export async function walkFiles(
  root: string,
  onEntry: (entry: WalkEntry) => "stop" | void,
): Promise<void> {
  const queue: string[] = [root];
  while (queue.length > 0) {
    const dir = queue.shift()!;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue; // unreadable directory: skip silently
      // 无法读取的目录：静默跳过
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith(".")) {
          queue.push(path.join(dir, entry.name));
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const absolute = path.join(dir, entry.name);
      const relative = path.relative(root, absolute).split(path.sep).join("/");
      if (onEntry({ absolute, relative }) === "stop") return;
    }
  }
}

/**
 * Convert a glob into a regular-expression source string.
 * `**` crosses directory boundaries, `*` stays within one segment,
 * `?` matches a single non-separator character.
 * 将 glob 转换成正则表达式源字符串。
 * `**` 可跨目录边界，`*` 只匹配单个路径段内，
 * `?` 匹配单个非分隔符字符。
 */
export function globToRegExpSource(glob: string): string {
  let out = "";
  for (let index = 0; index < glob.length; index++) {
    const char = glob[index]!;
    if (char === "*") {
      if (glob[index + 1] === "*") {
        // `**` matches any number of path segments.
        // `**` 匹配任意数量的路径段。
        if (glob[index + 2] === "/") {
          out += "(?:.*/)?";
          index += 2;
        } else {
          out += ".*";
          index += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (char === "?") {
      out += "[^/]";
    } else {
      out += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return out;
}

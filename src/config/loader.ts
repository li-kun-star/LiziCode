import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { configSchema, type LiziCodeConfig } from "./schema.js";

/**
 * User-level data home. Tests redirect it with LIZICODE_HOME so nothing is
 * ever written outside the project directory during development or CI.
 * 用户级数据目录。测试用 LIZICODE_HOME 重定向它，
 * 确保开发或 CI 期间不会向项目目录之外写入任何内容。
 */
export function dataHome(): string {
  return process.env.LIZICODE_HOME || path.join(os.homedir(), ".lizicode");
}

export function sessionsDir(): string {
  return path.join(dataHome(), "sessions");
}

/** Project-level LiziCode dir (memory, skills, config live here). */
/** 项目级 LiziCode 目录（memory、skills、配置都存放在这里）。 */
export function projectLiziDir(projectRoot: string): string {
  return path.join(projectRoot, ".lizicode");
}

function parseModelRef(ref: string): { provider?: string; model?: string } {
  const idx = ref.indexOf("/");
  if (idx === -1) return { model: ref };
  return {
    provider: ref.slice(0, idx),
    model: ref.slice(idx + 1),
  };
}

/**
 * Defense against the classic accident: pasting an API key into config.json
 * (which is safe to commit) and pushing it. Unknown to the schema by design —
 * keys come from environment variables — so any secret-looking field is a mistake.
 * 防范经典事故：把 API key 粘贴进 config.json（该文件本可安全提交）并推送出去。
 * schema 在设计上不识别这些字段——key 只来自环境变量——
 * 因此任何看起来像密钥的字段都是错误。
 */
const SECRET_FIELD_RE = /^(.*(?:api[_-]?key|apikey|secret|token|password|credential).*|sk-.*)$/i;

function findSecretLikeFields(value: unknown, prefix = ""): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) return hits;
  if (value !== null && typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      const field = prefix ? `${prefix}.${key}` : key;
      if (SECRET_FIELD_RE.test(key) || (typeof nested === "string" && /^sk-[A-Za-z0-9]/.test(nested))) {
        hits.push(field);
      } else {
        hits.push(...findSecretLikeFields(nested, field));
      }
    }
  }
  return hits;
}

export interface LoadedConfig {
  config: LiziCodeConfig;
  /** Non-fatal problems: unreadable file, schema violations of unknown shape. */
  /** 非致命问题：文件不可读、未知结构的 schema 校验失败等。 */
  warnings: string[];
}

/**
 * Load `.lizicode/config.json` from the project root and apply environment
 * overrides. Environment wins over file; CLI flags win over both (applied by
 * the caller on the returned object).
 * 从项目根目录加载 `.lizicode/config.json` 并应用环境变量覆盖。
 * 环境变量优先于文件；CLI 参数优先于两者（由调用方应用在返回对象上）。
 */
export function loadConfig(projectRoot: string): LoadedConfig {
  const warnings: string[] = [];
  let config: LiziCodeConfig = {};

  const file = path.join(projectRoot, ".lizicode", "config.json");
  try {
    const raw = readFileSync(file, "utf8");
    const json: unknown = JSON.parse(raw);
    const secretFields = findSecretLikeFields(json);
    if (secretFields.length > 0) {
      warnings.push(
        `${file} contains field(s) ${secretFields.map((f) => `"${f}"`).join(", ")} that look like API keys. ` +
          `Keys are read from environment variables only; this file may be committed — remove secrets from it.`,
      );
    }
    const parsed = configSchema.safeParse(json);
    if (parsed.success) {
      config = parsed.data;
    } else {
      warnings.push(
        `Invalid ${file}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      );
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      warnings.push(`Failed to read ${file}: ${(error as Error).message}`);
    }
  }

  // Environment overrides.
  // 环境变量覆盖。
  const envModel = process.env.LIZICODE_MODEL;
  if (envModel && envModel !== "mock") {
    const ref = parseModelRef(envModel);
    config = { ...config, provider: ref.provider ?? config.provider, model: ref.model ?? config.model };
  }
  const permMode = process.env.LIZICODE_PERMISSION_MODE;
  if (permMode === "ask" || permMode === "auto") {
    config = { ...config, permissionMode: permMode };
  }

  return { config, warnings };
}

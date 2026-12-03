import type { StreamFn } from "@earendil-works/pi-agent-core";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import {
  fauxAssistantMessage,
  fauxProvider,
  type FauxProviderHandle,
  type Model,
  type MutableModels,
} from "@earendil-works/pi-ai";

export class ModelNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelNotConfiguredError";
  }
}

export interface ModelRef {
  provider?: string;
  model?: string;
}

/**
 * ModelRegistry owns the pi-ai provider collection.
 *
 * Real usage registers every built-in provider (auth comes from environment
 * variables such as ANTHROPIC_API_KEY). Tests and `--mock` mode additionally
 * register the deterministic faux provider so the full agent loop runs
 * without any network access.
 * ModelRegistry 持有 pi-ai 的 provider 集合。
 * 真实使用时会注册所有内置 provider（鉴权来自 ANTHROPIC_API_KEY 等环境变量）。
 * 测试和 `--mock` 模式还会额外注册确定性的 faux provider，
 * 让完整的 agent 循环无需任何网络访问即可运行。
 */
export class ModelRegistry {
  readonly models: MutableModels;
  private mock?: FauxProviderHandle;
  private outputCap?: number;

  constructor() {
    this.models = builtinModels();
  }

  /**
   * Cap per-request max_tokens regardless of the model catalog value.
   * Useful with prepaid credit limits (e.g. OpenRouter 402 preflight).
   * 无论模型目录中的值是多少，都为每次请求的 max_tokens 设置上限。
   * 在预付费额度受限时很有用（例如 OpenRouter 的 402 预检）。
   */
  setMaxOutputTokens(cap: number | undefined): void {
    this.outputCap = cap;
  }

  /** Register a scripted offline provider and return its model. */
  /** 注册一个脚本化的离线 provider 并返回其模型。 */
  enableMock(): Model<string> {
    if (!this.mock) {
      this.mock = fauxProvider({
        provider: "mock",
        models: [{ id: "lizicode-mock", name: "LiziCode Mock" }],
      });
      this.models.setProvider(this.mock.provider);
    }
    // Default reply so one-shot CLI runs (`-p`) produce useful output without
    // scripting; tests override this via setResponses.
    // 默认回复：让一次性 CLI 运行（`-p`）无需脚本即可产生有用输出；
    // 测试可通过 setResponses 覆盖它。
    this.mock.setResponses([
      fauxAssistantMessage(
        "[LiziCode mock model] No real provider is configured. Set ANTHROPIC_API_KEY / OPENAI_API_KEY " +
          "or choose a model in .lizicode/config.json to talk to a real LLM.",
      ),
    ]);
    return this.mock.getModel();
  }

  get mockHandle(): FauxProviderHandle | undefined {
    return this.mock;
  }

  /**
   * Resolve a concrete model from an optional provider/model pair.
   * Priority: explicit ref > first auth-configured model.
   * Throws ModelNotConfiguredError with actionable guidance when nothing is usable.
   * 从可选的 provider/model 对解析出具体模型。
   * 优先级：显式 ref > 第一个已配置鉴权的模型。
   * 当没有任何可用模型时，抛出带有可操作指引的 ModelNotConfiguredError。
   */
  async resolve(ref?: ModelRef): Promise<Model<any>> {
    const wantsMock = ref?.provider === "mock";
    if (this.mock && (wantsMock || (!ref?.provider && !ref?.model))) {
      return this.mock.getModel();
    }

    if (ref?.provider && ref?.model) {
      const found = this.models.getModel(ref.provider, ref.model);
      if (!found) {
        throw new ModelNotConfiguredError(
          `Unknown model "${ref.provider}/${ref.model}". ` +
            `Run \`lizicode --list-models\` or check .lizicode/config.json.`,
        );
      }
      return found;
    }

    if (ref?.model) {
      for (const candidate of this.models.getModels()) {
        if (candidate.id === ref.model) return candidate;
      }
      throw new ModelNotConfiguredError(`Unknown model id "${ref.model}" in any registered provider.`);
    }

    // No preference: pick the first available model from a configured provider.
    // 无偏好：从已配置的 provider 中挑选第一个可用模型。
    const available = ref?.provider
      ? await this.models.getAvailable(ref.provider)
      : await this.models.getAvailable();
    const first = available[0];
    if (first) return first;

    throw new ModelNotConfiguredError(
      "No API key found for any supported provider.\n" +
        "Set one of ANTHROPIC_API_KEY, OPENAI_API_KEY, GROQ_API_KEY, ... in your environment,\n" +
        `or set {"provider": "...", "model": "..."} in .lizicode/config.json,\n` +
        `or run with a scripted offline model via LIZICODE_MODEL=mock.`,
    );
  }

  /** Stream function handed to the pi Agent runtime. */
  /** 交给 pi Agent runtime 的 stream 函数。 */
  readonly streamFn: StreamFn = (model, context, options) => {
    const requested = options?.maxTokens ?? (model as { maxTokens?: number }).maxTokens;
    const maxTokens =
      this.outputCap !== undefined && requested !== undefined
        ? Math.min(requested, this.outputCap)
        : requested;
    return this.models.streamSimple(model, context, { ...options, ...(maxTokens !== undefined ? { maxTokens } : {}) });
  };

  listCatalog(provider?: string): Model<any>[] {
    return [...this.models.getModels(provider)];
  }

  async availableWithAuth(): Promise<Model<any>[]> {
    return [...(await this.models.getAvailable())];
  }
}

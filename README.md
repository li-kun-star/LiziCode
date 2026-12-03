<div align="center">

# LiziCode

**一个极简但完整的 Coding Agent Harness —— 用一下午读完，理解编码智能体到底如何工作。**

![checks](https://img.shields.io/badge/checks-typecheck%20%C2%B7%20lint%20%C2%B7%20build%20%C2%B7%20145%20tests-success)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.19-brightgreen)](./package.json)
[![Tests](https://img.shields.io/badge/tests-145%20passing-success)](./tests)

基于 [Pi](https://github.com/earendil-works/pi) 运行时 · TypeScript · ESM · 约 5000 行源码，每一行都值得读。

[快速开始](#快速开始) · [功能特性](#功能特性) · [架构](#架构总览) · [配置](#配置) · [文档](#文档导航) · [测试](#测试)

</div>

---

## 这是什么

大多数 Coding Agent 是产品：几十万行代码、闭源或结构庞杂，很难完整装进脑子里。LiziCode 走的是另一条路——**一个能在一个下午读完的完整 Agent Harness**，同时又具备生产级 Agent 的全部核心子系统：

```text
模型接入  +  Agent 循环  +  工具系统  +  权限闸门  +  会话持久化
+  上下文工程  +  Skills  +  MCP  +  子代理  +  流式 TUI
```

它可以直接跑真实任务：能连 Anthropic、OpenAI、DeepSeek、OpenRouter、Groq、Mistral、Google 等 Pi 支持的所有提供商；也能在完全离线的情况下，用脚本化的 Mock 模型跑通整条链路。由于底座是 [Pi](https://github.com/earendil-works/pi) 的运行时（`pi-agent-core`、`pi-ai`、`pi-tui`），这里没有"演示用"的空壳代码——循环真的在流式输出，工具真的在执行，会话真的在落盘。

### 设计哲学

1. **极简但完整**：每个子系统都用最短的代码实现真实产品级行为，不堆功能，也不省略关键约束。
2. **规则进代码，不进提示词**：权限、路径边界、输出截断等确定性规则由 Harness 强制执行，system prompt 刻意保持简短。
3. **崩溃安全优先**：会话采用同步追加写入，宁可微秒级阻塞，也不丢失已经显示给用户的消息。
4. **Fail-closed 权限**：未知工具、未知命令、不可用的审批弹窗，一律默认询问或拒绝，绝不默认放行。
5. **不重复造轮子**：Agent 循环复用 Pi，LiziCode 的全部价值在于围绕它构建的**策略层**。

## 演示

```text
$ lizicode
┌──────────────────────────────────────────────────────────┐
│ LiziCode v1.0 — a minimal Coding Agent built on Pi       │
│                                                          │
│ ❯ you                                                    │
│   why do the tests fail?                                 │
│                                                          │
│ ● bash npm test                                          │
│   ✗ exit 1 · 2.4s                                        │
│                                                          │
│ ● edit src/math.ts                                       │
│   ✓ +1 -1                                                │
│   - return a - b                                         │
│   + return a + b                                         │
│                                                          │
│ ● bash npm test                                          │
│   ✓ exit 0 · 1.9s                                        │
│                                                          │
│ Fixed: add() subtracted instead of adding. Tests pass.   │
├──────────────────────────────────────────────────────────┤
│ ◐ thinking…                                              │
│ > _                                                      │
│ ● ready · anthropic/claude-sonnet-4 lizicode · ctx ~12k  │
└──────────────────────────────────────────────────────────┘
```

## 功能特性

- **7 个内置工具**：`read`（带行号与窗口）、`write`、`edit`（精确匹配 + diff 预览）、`bash`（超时、可中止、输出截断）、`grep`、`find`、`ls`，加上 `load_skill` 与 4 个子代理工具，全部通过同一个注册表暴露给模型。
- **流式 TUI**：token 实时渲染；工具调用显示 `● bash npm test → ✓ exit 0 · 2.4s`；编辑显示 `+12 -3` 的 diff。
- **权限闸门**：项目内读取直接放行；写入、安装依赖和危险 Shell 命令会弹出审批对话框（*仅本次允许 / 始终允许该模式 / 拒绝*）。风险分类器能区分 `npm test`、`rm -rf` 和 `curl … | sh`。
- **会话持久化**：每次交互式启动都拥有一个会话（`~/.lizicode/sessions` 下的追加式 JSONL）。支持 `--continue`（仅续接当前目录最近的会话）、`--session <id>` 和 `/resume`；`/new` 随时开启新会话。
- **上下文工程**：超长工具结果掐头留尾，完整输出归档为 artifact；超过 token 预算后，旧对话压缩成 `<conversation-summary>` 交接笔记，最近消息保持原样。
- **项目记忆**：仓库根目录的 `LIZI.md` 会注入 system prompt（同时兼容 `AGENTS.md` / `CLAUDE.md`）。
- **渐进式 Skills**：`.lizicode/skills/<name>/SKILL.md`；系统提示词里只放名称和描述，正文由模型按需调用 `load_skill` 加载。
- **MCP 集成**：启动时并行连接 `.lizicode/config.json` 中配置的 stdio 服务器，工具合并进同一注册表；单个服务器故障不会拖垮整个进程。
- **只读子代理**：最多 3 个并发 worker，独立上下文与中止信号；`spawn_agent` / `wait_agent` / `list_agents` / `close_agent` 四个监督工具仅根代理可用。
- **斜杠命令**：`/help /new /clear /resume /sessions /model /skills /mcp /agents /compact /status /exit`。
- **零配置体验**：没有 API key 也能启动——自动进入 Mock 模式并展示配置引导面板。

## 快速开始

环境要求：**Node.js ≥ 22.19**（ESM）。

```bash
git clone https://github.com/li-kun-star/LiziCode.git
cd LiziCode
npm install
npm run build
```

```bash
npm run dev                                  # 开发模式：直接启动全屏 TUI
npm link                                     # 可选：把 lizicode 命令装到全局
ANTHROPIC_API_KEY=sk-… npm run dev           # 使用真实模型（key 只从环境变量读取）
LIZICODE_MODEL=mock npm run dev              # 离线模式：脚本化 Mock 模型，零配置
lizicode -p "描述这个项目"                     # 一次性模式（默认只读）
lizicode -p "重构 x" --permission-mode auto   # 显式允许无人值守写入
```

> **还没有 key？** 直接运行 `npm run dev` 即可：LiziCode 会进入 Mock 模式，并显示一份配置指引（导出 key → 重启）。不需要提前准备任何配置文件。

> **非交互模式的安全语义：** `-p` 没有审批对话框，因此所有 ASK 级操作都会被**拒绝**，除非显式传入 `--permission-mode auto`（或设置 `LIZICODE_PERMISSION_MODE=auto`）。只读命令不受影响。

### CLI 参数

| 参数 | 说明 |
|---|---|
| `lizicode` | 启动交互式 TUI 会话 |
| `lizicode -p "<prompt>"` | 一次性运行并打印结果 |
| `-c, --continue` | 续接当前目录最近的会话 |
| `-s, --session <id>` | 续接指定 ID 的会话 |
| `-m, --model <provider/model>` | 本次运行覆盖模型 |
| `--permission-mode ask\|auto` | 审批模式，默认 `ask` |
| `--mock` | 使用离线 Mock 模型 |
| `--list-models` | 列出已配置凭证的可用模型 |
| `--help` / `--version` | 帮助 / 版本 |

### 环境变量

| 变量 | 用途 |
|---|---|
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / … | 各提供商凭证（由 Pi 的模型目录解析） |
| `LIZICODE_MODEL` | 默认模型，如 `anthropic/claude-sonnet-4`；设为 `mock` 进入离线模式 |
| `LIZICODE_PERMISSION_MODE` | 默认审批模式：`ask` 或 `auto` |
| `LIZICODE_HOME` | 重定向数据目录（会话、artifact；测试用） |

## 配置

项目级配置位于 `.lizicode/config.json`，所有字段均可选：

```json
{
  "provider": "openrouter",
  "model": "anthropic/claude-haiku-4.5",
  "maxOutputTokens": 16384,
  "permissionMode": "ask",
  "context": {
    "compactAboveTokens": 80000,
    "keepRecentMessages": 12,
    "maxToolResultChars": 30000
  },
  "mcpServers": {
    "example": {
      "command": "node",
      "args": ["server.js"],
      "env": { "TOKEN": "…" },
      "cwd": "."
    }
  }
}
```

优先级：**CLI 参数 > 环境变量 > 配置文件**。

| 字段 | 默认值 | 作用 |
|---|---|---|
| `provider` / `model` | 第一个已配置凭证的提供商 | 默认模型 |
| `maxOutputTokens` | `16384` | 单次请求输出 token 上限（避免预付费额度预检失败） |
| `permissionMode` | `ask` | `ask` 弹窗审批；`auto` 自动批准（CI/自动化） |
| `context.compactAboveTokens` | `80000` | 触发自动压缩的估算 token 阈值 |
| `context.keepRecentMessages` | `12` | 压缩时始终原样保留的最近消息数 |
| `context.maxToolResultChars` | `30000` | 单条工具结果进入 transcript 的字符上限 |
| `mcpServers` | 无 | stdio MCP 服务器定义（`timeoutMs` 为初始化握手超时） |

## 项目记忆、Skills 与 MCP

**项目记忆**：在仓库根目录创建 `LIZI.md`，内容会作为 `## Project memory` 段落注入 system prompt。`AGENTS.md`、`CLAUDE.md` 会被一并读取（优先级依次靠后）。

**Skills**：每个技能一个目录——

```markdown
---
name: code-review
description: Review code changes for correctness and maintainability.
---
# 这里是完整指令正文，仅在模型调用 load_skill 时才进入上下文
```

发现顺序：用户级 `~/.lizicode/skills` → 项目级 `.lizicode/skills`，同名技能以项目级覆盖用户级。

**MCP**：在 `.lizicode/config.json` 的 `mcpServers` 中声明 stdio 服务器。启动时并行握手，失败服务器只记录状态；工具名冲突时自动加 `<server>_` 前缀；`/mcp` 可查看状态与工具数。

## 安全模型

LiziCode 的权限系统是**审批层 + 工作区路径守卫，而不是操作系统沙箱**：

- 文件工具在每次 I/O 前做双向 `realpath` 规范化校验，`link -> /etc/hosts` 这类符号链接逃逸会被拒绝。
- Shell 命令经过三级风险分类（`safe` / `write` / `destructive`），再进入审批流程；但被批准的 `bash` 拥有与你当前用户相同的权限。
- 灾难级命令（如 `rm -rf /`、`mkfs`、裸设备写入）属于硬拒绝，`auto` 模式也无法放行。
- 运行真正不可信的代码或任务时，请使用容器 / 虚拟机等外部隔离。
- **API key 只存在于环境变量**。`.gitignore` 已排除 `.env*`、`*.key`、`*.pem` 与 `.lizicode/*.local.json`；若在准备提交的 `config.json` 中发现疑似密钥字段，启动时会打印醒目警告。

## 架构总览

```text
TUI (src/tui)
   │
   ▼
LiziCodeRuntime (src/agent/runtime.ts)
   ├── Context       (src/context)    截断 / 预算 / 压缩
   ├── Permission    (src/permissions) 分类 / 规则 / 审批
   └── Session       (src/session)    JSONL 持久化
   │
   ▼
Pi Agent Core (@earendil-works/pi-agent-core)
   ├── Model  (pi-ai + src/model)
   └── Tools  (src/tools registry)
          ├── 内置 7 工具
          ├── MCP (src/mcp)
          └── 子代理 (src/agents)
```

LiziCode 通过 Pi `Agent` 暴露的五个扩展点接入全部策略，`runtime.ts` 只有约 100 行：

| 钩子 | 安装的策略 |
|---|---|
| `streamFn` | 从模型注册表发起带凭证解析的流式请求 |
| `beforeToolCall` | 权限闸门，可阻断并把原因返回给模型 |
| `afterToolCall` | 工具结果截断与归档 |
| `transformContext` | 每次请求前评估并执行上下文压缩 |
| `subscribe` | 每条定稿消息落盘到会话文件 |

循环本身（何时停止、如何解析工具调用、如何并发执行工具）完全由 Pi 负责——LiziCode 只注入策略，不重写控制流。完整模块地图、数据流与职责边界见 [ARCHITECTURE.md](./ARCHITECTURE.md)。

### 目录结构

```text
src/
  agent/        Pi Agent 装配与 system prompt
  tools/        7 个内置工具、注册表、工作区路径守卫
  permissions/  Shell 风险分类器、静态规则、运行时闸门
  context/      工具结果截断与上下文压缩
  session/      追加式 JSONL 会话存储
  skills/       Skill 发现与渐进式加载
  mcp/          stdio MCP 客户端与工具适配
  agents/       只读子代理监督
  tui/          终端界面、组件映射、斜杠命令
  cli/          参数解析、入口、命令实现
  config/       配置加载与 Zod 校验
  model/        多提供商模型注册表
  bootstrap.ts  全部子系统的总装入口
tests/          145 个完全离线的单元 / 集成 / E2E / PTY 测试
docs/           27 章中文架构 Wiki + 图解版
fixtures/       E2E 使用的示例仓库、故障仓库与 Mock MCP 服务器
patches/        pi-tui 斜杠命令补全修复补丁
```

## 测试

全部测试**完全离线**，不需要任何 API key：

```bash
npm test            # 145 个测试：单元、集成、E2E、TUI、CLI 冒烟
npm run typecheck   # 严格 TypeScript 检查
npm run lint        # ESLint
npm run build       # tsc → dist/
```

核心 E2E 测试用一个确定性的脚本化 Mock 模型驱动**真实的** Agent 循环，走完 `bash → read → edit → bash → final`，修复一个故意写坏的示例项目，然后断言示例项目的测试通过、会话文件完整。MCP 集成测试会真正拉起一个 stdio 服务器子进程。质量门禁可用一条命令复现：

```bash
npm run typecheck && npm run lint && npm run build && npm test
```

## 文档导航

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | 架构地图：模块、数据流、Pi 与 LiziCode 的职责边界 |
| [docs/wiki/](./docs/wiki) | 27 章中文深度 Wiki：从快速开始到每个子系统的实现细节 |
| [docs/eli5.html](./docs/eli5.html) | 与 Wiki 一一对应的图解版，适合先建立直觉 |
| [src/agent/runtime.ts](./src/agent/runtime.ts) | 建议的第一站：策略层如何接入 Pi（约 100 行） |
| [tests/harness.e2e.test.ts](./tests/harness.e2e.test.ts) | 整个故事浓缩成的一个可执行场景 |

## 与同类项目对比

LiziCode 不在功能数量上竞争，而是在**可读性**上竞争。如果你好奇"从敲下 prompt 到执行 `rm -rf` 之间到底发生了什么"，这张表就是为你准备的：

| 项目 | 语言 | 源码 | 定位 | 适合作为第一个精读的 Agent？ |
|---|---|---|---|---|
| **LiziCode** | TypeScript | MIT | 完整的学习型 Harness | ✅ 约 5000 行，配 Wiki 与架构文档 |
| Claude Code | TypeScript* | ✗ 闭源 | 生产级 Agent 产品 | ✗ |
| OpenAI Codex CLI | Rust | 开源 | 生产级 Agent CLI | ⚠️ 体量较大 |
| OpenCode | TS + Go | 开源 | 生产级 Agent IDE/CLI | ⚠️ 多进程架构 |
| Gemini CLI | TypeScript | Apache-2.0 | 生产级 Agent CLI | ⚠️ 体量较大 |
| Aider | Python | Apache-2.0 | Git 中心的 AI 结对编程 | ⚠️ 架构差异大 |
| pi coding-agent | TypeScript | 开源 | Pi 上的全功能 Agent + SDK | ✅ 读完 LiziCode 后的进阶 |
| MiniCode | TypeScript | 开源 | 教学型迷你 Agent | ✅ 同类思路 |

<sub>* Claude Code 发布的是压缩混淆产物，内部实现只能从行为推断。</sub>

**大多数教程没有的东西**：带真实审批对话框的权限系统、可恢复的 JSONL 会话、上下文压缩、渐进披露 Skills、实时 MCP 集成、受监督的只读子代理——它们全部接在流式 TUI 上，并且全部用脚本化模型离线测试过。

## 常见问题

**没有 API key 能体验吗？**
可以。`npm run dev` 或 `--mock` 会进入 Mock 模式，完整走通工具调用、权限、会话与 TUI，只是模型回复是预先编排的。

**它会写我的哪些文件？**
- `.lizicode/config.json`、`.lizicode/skills/`：仅在你手动创建时读取；
- `~/.lizicode/sessions/*.jsonl`：会话记录（可用 `LIZICODE_HOME` 重定向）；
- `~/.lizicode/sessions/artifacts/`：被截断工具的完整输出；
- 其余写入都发生在你当前的项目目录内，并受权限闸门约束。

**和 Pi 是什么关系？**
Pi 提供 Agent 循环、模型目录、流式传输与终端组件；LiziCode 在它之上实现工具、权限、会话、上下文、Skills、MCP 与子代理等策略层。二者是"运行时 vs Harness"的关系，而不是 fork。

**为什么叫 LiziCode？**
这是作者的个人项目命名；代码结构、设计文档与测试都围绕"可读完、可验证"这一目标构建。

## 参与贡献

欢迎 Issue 和 PR。代码标准就是项目本身已经设定的标准：小模块、明确边界、测试无需联网即可运行。如果一个特性需要超过约 300 行才能讲清楚，它大概率应该待在更底层的组件里。

## 致谢

- [Pi](https://github.com/earendil-works/pi)（Earendil）——运行时基础，也是现代 Coding Agent 的最佳参考实现。
- [MiniCode](https://github.com/LiuMengxuan04/MiniCode) —— "通过动手搭建 Harness 来学习"这一形式的灵感来源。

## License

[MIT](./LICENSE)

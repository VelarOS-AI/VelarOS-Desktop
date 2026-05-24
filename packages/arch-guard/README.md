# @velaros/arch-guard

## Responsibility

`@velaros/arch-guard` 是一个**与项目无关、可配置、可扩展**的架构守护引擎（architecture guardrail engine）。它负责：

- 定义 check / plugin / config 的公共模型。
- 加载配置、调度 checks、应用 baseline 与 inline suspend。
- 输出 console / JSON / SARIF / GitHub reporter。
- 内置极少量所有 JS/TS 项目都可直接复用的基础规则，例如跨文件重复代码块检测。

引擎本身**不承载项目策略**：层边界、import 黑白名单、包契约、i18n、docs、comments、项目 code-style 等都应放进项目插件。VelarOS 自己的项目规则在 `@velaros/arch-guard-velaros` 与仓库根的 `arch-guard.config.mjs` / `.arch-guard/baseline.json` 维护。

## Public Imports

- `@velaros/arch-guard` —— 主入口：`defineConfig`、`defineCheck`、`definePlugin`、Runner 调度入口、`Baseline` / `Violation` / `Severity` / `Report` 等核心结果模型。
- `@velaros/arch-guard/core` —— 公开 `defineCheck` / `definePlugin` / `Baseline` / `Severity` / `Report` / `ArchGuardLogger` 等底层模型，给宿主写自定义 check 用。
- `@velaros/arch-guard/utils` —— 通用工具：文件 / 路径 / glob / TS AST helper。
- `@velaros/arch-guard/config` —— `defineConfig` / `loadConfig` / `ResolvedConfig` / `UserConfig`，宿主项目用来声明 config 文件。
- `@velaros/arch-guard/reporters` —— 内置 reporter 集合（console / JSON / baseline-diff 等）。
- `@velaros/arch-guard/checks` —— 内置通用 check 套件 barrel。
- `@velaros/arch-guard/checks/duplication` —— 跨文件重复代码块识别。

`bin/arch-guard` CLI 也走同样的入口加载 config，做 `bun run arch-guard --config arch-guard.config.mjs`。

## Boundary

引擎层必须保持**宿主与业务无关**：

- 不得在源码里硬编码 VelarOS 的目录结构、包名、layer 名、prompt feature、tool name 或任何业务术语，全部由 `defineConfig` 注入。
- 不得依赖 Electron、Node 之外的运行时（如 renderer / DOM），check 必须在 Node 子进程里能跑起来。
- 不得依赖业务包（`@velaros/core` / `@velaros/agent-runtime` 等）—— 那是宿主一侧的协议，引擎只负责验证。
- 内置 check 只能是所有 JS/TS 项目都适用的基础检查；项目策略型 checks 放入对应 plugin。
- baseline 文件路径、严重级映射、reporter 选择由调用方决定，引擎不约定单一全局位置。
- 普通 `run` 在完整检查时会自动移除已经不再命中的 baseline 条目；`--only` / `--skip` / `--tag` 过滤运行不会清理，避免误删未执行规则的历史项。
- 指定文件、目录、glob 或 changed-files 的局部运行也不会清理 baseline，避免把未扫描文件误判为已修复。
- `rules['check/id'] = false` 与 `severity: 'off'` 等价，都会从本次运行中关闭该 check；`list` / `explain` 展示的是合并 plugin defaults 与用户配置后的有效 severity。

## CLI 文件范围

`run` 和 `verify` 支持像 ESLint 一样按文件范围执行：

```bash
arch-guard src/main/foo.ts packages/core/src
arch-guard run --file src/main/foo.ts --file 'packages/core/src/**/*.ts'
arch-guard verify --changed
arch-guard run --changed --base main
arch-guard run --staged
```

局部模式会把扫描根缩到相关目录，并继续遵守 config 里的 `files.roots`、`files.extensions` 和 `files.excludePatterns`。

## 自动修复（autofix）

- 在 `arch-guard.config` 顶层可设 `fix: true`，对**已实现 `ViolationInput.applyFix`** 的违规在 `run` 结束后尝试改写源码；默认不写配置即为关闭。
- CLI：`arch-guard run --fix` 强制开启，`--no-fix` 强制关闭（均覆盖配置文件）。
- 可按 check 关闭：`rules: { 'some/check-id': { fix: false } }`。
- `baseline update` / `baseline check` **不会**运行 autofix，避免在生成基线时改动工作区。
- **同轮、同文件内**的多个修复先按 `ViolationInput.fixPhase` **升序**（数值**越小越早**），再按 `fixStartOffset` **降序**（源码偏移靠后先改，减少错位）。未设置 `fixPhase` 的修复视为默认大阶段（排在后）。
- `run` 在开启修复时仍会**多轮复跑** checks（默认最多 5 轮，见 `RunOptions.maxFixIterations`），直到本轮没有可修复项或达到上限，吸收「上一轮改写后才出现」的下游简化。
- 各条规则是否提供修复由插件实现；无 `applyFix` 的违规不受影响。
- 规则作者做 AST 节点替换时应优先使用 `FixContext.replaceTextRange(relativePath, { start, end }, replacement)`，不要手写 `readTextFile + slice + writeTextFile`。该方法默认保留替换区间开头的空白/注释 trivia，避免使用 `node.getFullStart()` 时把 `&& typeof …` 拼成 `&&isString(…)` 这类坏代码。
- 删除类修复可以显式传 `{ preserveLeadingTrivia: false }`；整文件重写、导入重排等批量操作才直接调用 `writeTextFile`。

## Example

```ts
// arch-guard.config.mjs
import { defineConfig } from '@velaros/arch-guard'
import { crossFileDuplication } from '@velaros/arch-guard/checks/duplication'

export default defineConfig({
  rootDir: process.cwd(),
  checks: [crossFileDuplication],
})
```

## 行内暂缓标记（专有，与 ESLint / ts-ignore 分离）

对与某条 violation 绑定的报错（报表含 `file`；行级暂缓还需 `line`），可在源码中使用 **arch-guard 自有注释**临时过滤该条报告（在 **baseline 比对之前**执行）。仍需在团队协作中 **对白说明** 与 **可追溯还债**——见宿主项目的 Cursor 禁令。

每条标记 **必须** 含 **`理由：`** 或 **`理由:`**，且定向暂缓理由不少于 **8 个 Unicode 码点**；scope 中含 **`*`** 时理由不少于 **24** 码点。禁止无理由的裸 token。

### `@arch-guard:suspend-file`

仅扫描文件 **前 120 行**。暂缓 **整文件** 内所列 check 的报告（可多选，`//` 或单行 `/* */`）。

```text
// @arch-guard:suspend-file velaros/code-style/require-chinese-comments 理由：此为生成源码，还请债见工单 #123。
```

**不得**在 `suspend-file` 中使用 `*`。

### `@arch-guard:suspend`

在报错行 **向上至多 36 行**（含该行）查找 `suspend`，匹配 scope 后即暂缓该 violation。

```text
// @arch-guard:suspend velaros/code-style/forbid-console 理由：过渡期包装层，迁至 TimerScope 后删除。
// @arch-guard:suspend rule:duplicate-unknown-json-helper 理由：与权威 helper 误报，跟进 issue。
```

scope 语义：

| 写法                                        | 匹配                                               |
| ------------------------------------------- | -------------------------------------------------- |
| 完整 `checkId`（如 `velaros/code-style/…`） | `Violation.checkId`                                |
| `rule:<suffix>`                             | `Violation.ruleId` 与该串全等或以 `/<suffix>` 结尾 |
| `*`（慎用）                                 | 任意 check ，理由须更长                            |

逗号分隔多 scope。

主入口导出符号名供引用：`ARCH_GUARD_SUSPEND_LINE`、`ARCH_GUARD_SUSPEND_FILE`、`ARCH_GUARD_SUSPEND_ALL`。

## License

MIT

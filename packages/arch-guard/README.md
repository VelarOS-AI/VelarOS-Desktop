# @velaros/arch-guard

## Responsibility

`@velaros/arch-guard` 是一个**与项目无关、可配置、可扩展**的架构守护引擎（architecture guardrail engine）。把架构约束沉淀成可机器验证的规则，跑在 CI / 本地 check 流里：

- **层边界**（layer boundaries）：声明 `src/main` / `src/renderer` / `src/shared` 等分层并禁止反向 / 跨层 import。
- **import 黑白名单**：禁用项目策略已下线的外部入口，强制走规范的 barrel。
- **包契约**（package contracts）：发布包必须有 README（含本节列出的章节）、`package.json` 的 `name/main/types/exports/files/scripts` 满足规范、`@scope/*` 间的 import 必须由目标包 `exports` 暴露并在依赖表中声明。
- **i18n parity**：多 locale 文件 key 集合与插值参数一致。
- **docs harness**：docs 路径稳定、Markdown 内部链接可解析、模块文档索引完整。
- **code-style guardrails**：项目级表达统一约束（例如禁止 `?? undefined` nullish churn、禁止业务文件里手写大段同源同名字段拷贝、禁止双重 `as` 断言）。
- **comments / duplication**：注释（中文注释基线等）与重复结构识别。

引擎本身**不带任何业务硬编码**：所有规则、layer 划分、baseline、严重级覆盖都通过 `defineConfig` 装配。VelarOS 自己的项目规则在仓库根的 `arch-guard.config.mjs` / `.arch-guard/baseline.json` 维护。

## Public Imports

- `@velaros/arch-guard` —— 主入口：`defineConfig`、`defineCheck`、`definePlugin`、Runner 调度入口、`Baseline` / `Violation` / `Severity` / `Report` 等核心结果模型。
- `@velaros/arch-guard/core` —— 公开 `defineCheck` / `definePlugin` / `Baseline` / `Severity` / `Report` / `ArchGuardLogger` 等底层模型，给宿主写自定义 check 用。
- `@velaros/arch-guard/utils` —— 通用工具：文件 / 路径 / glob / TS AST helper。
- `@velaros/arch-guard/config` —— `defineConfig` / `loadConfig` / `ResolvedConfig` / `UserConfig`，宿主项目用来声明 config 文件。
- `@velaros/arch-guard/reporters` —— 内置 reporter 集合（console / JSON / baseline-diff 等）。
- `@velaros/arch-guard/checks` —— 内置 check 套件 barrel；通常用下面更细粒度的子入口按需引入。
- `@velaros/arch-guard/checks/imports` —— 层边界、forbidden import、cyclic import 等 import 维度规则。
- `@velaros/arch-guard/checks/packages` —— Publishable Package Boundaries：发布包 manifest / README / artifact / 跨包 import 契约。
- `@velaros/arch-guard/checks/i18n` —— 多 locale key 集 / 插值参数一致性。
- `@velaros/arch-guard/checks/docs` —— docs 路径稳定、Markdown 链接、docs 索引完整。
- `@velaros/arch-guard/checks/code-style` —— 项目级表达约束（`?? undefined` / 双 `as` / object literal field churn …）。
- `@velaros/arch-guard/checks/comments` —— 注释规范（含中文注释基线）。
- `@velaros/arch-guard/checks/duplication` —— 重复结构 / 拷贝粘贴识别。

`bin/arch-guard` CLI 也走同样的入口加载 config，做 `bun run arch-guard --config arch-guard.config.mjs`。

## Boundary

引擎层必须保持**宿主与业务无关**：

- 不得在源码里硬编码 VelarOS 的目录结构、包名、layer 名、prompt feature、tool name 或任何业务术语，全部由 `defineConfig` 注入。
- 不得依赖 Electron、Node 之外的运行时（如 renderer / DOM），check 必须在 Node 子进程里能跑起来。
- 不得依赖业务包（`@velaros/core` / `@velaros/agent-runtime` 等）—— 那是宿主一侧的协议，引擎只负责验证。
- 内置 check 套件必须按"领域子入口"暴露，单条 check 即使不被使用也不能引入额外副作用或全局状态。
- baseline 文件路径、严重级映射、reporter 选择由调用方决定，引擎不约定单一全局位置。

## Example

```ts
// arch-guard.config.mjs
import { defineConfig } from '@velaros/arch-guard'
import { layerBoundaryChecks, forbiddenImportsCheck } from '@velaros/arch-guard/checks/imports'
import { packageContractChecks } from '@velaros/arch-guard/checks/packages'

export default defineConfig({
  root: process.cwd(),
  baseline: '.arch-guard/baseline.json',
  checks: [
    ...layerBoundaryChecks({
      layers: {
        main: ['src/main/**'],
        renderer: ['src/renderer/**'],
        shared: ['src/shared/**', 'packages/core/**'],
      },
      forbidden: [{ from: 'shared', to: ['main', 'renderer'] }],
    }),
    forbiddenImportsCheck({ from: 'src/renderer/**', forbidden: ['fs', 'path'] }),
    ...packageContractChecks(),
  ],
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

| 写法 | 匹配 |
| --- | --- |
| 完整 `checkId`（如 `velaros/code-style/…`） | `Violation.checkId` |
| `rule:<suffix>` | `Violation.ruleId` 与该串全等或以 `/<suffix>` 结尾 |
| `*`（慎用） | 任意 check ，理由须更长 |

逗号分隔多 scope。

主入口导出符号名供引用：`ARCH_GUARD_SUSPEND_LINE`、`ARCH_GUARD_SUSPEND_FILE`、`ARCH_GUARD_SUSPEND_ALL`。

## License

MIT

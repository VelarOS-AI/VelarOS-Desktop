# HANDOFF — CSS / design-token 整理（纯样式分支）

> 分支：CSS / design tokens / 主题专项 worktree
> 结论：**当前 token 层已经是单一真相、命名成体系、零未用变量、零重复定义**。本轮未做任何改值/改 className 的编辑（严守「视觉不变」铁律）。下面记录审计结论 + 需要后续（改 className 或可能影响视觉，超出本轮范围）才能落的清单。

## 一、现状盘点（已经很干净）

- **单一主题真相**：`packages/ui/src/styles/tokens/design-tokens.css` 为入口，`@import` 拆成
  - `tokens/theme-light.css`（`:root, [data-theme='light']`，全部语义/UI/status/workbench/dt token）
  - `tokens/theme-dark.css`（`[data-theme='dark']` 占位，待实现）
  渲染端 `src/renderer/src/index.css → styles/entry/tailwind.css` 通过 `@import` 引入，再用 `@theme inline` 把语义变量桥接到 Tailwind（`--color-*`、`--radius-*`）。明/暗主题已经是「按文件分离 + 同名 token 覆盖」的标准结构。
- **命名已成体系**：`--ui-*`（font/radius/space/border/shadow/control-height/transition）、`--status-*`、`--workbench-*`、`--shell-sidebar-*`、`--dt-*`、`--brand-chrome-*`、`--memory-*`。语义优先，前缀即命名空间。
- **零未用变量**：对 `src/renderer/src/styles/**` 内全部本地定义的 CSS 变量逐个反查（同时匹配 `var(--x)` 与 fallback 形式 `var(--x, …)`），**无一为零引用**。
  - 注意陷阱：`--memory-page-violet/-amber/-stone` 用 `grep 'var(--memory-page-violet)'` 看似 0 引用，实际都以 `var(--memory-page-violet, #7c3aed)` 形式被 `MemoryGraphChat.module.css` 与 `features/memory/graph/MemoryGraphStyles.tsx` 消费，且有测试 `src/test/renderer/features/memory/memoryGraphEmptyState.test.ts` 断言其定义字面量存在。**勿删**。
- **无重复定义**：`theme-light.css` `:root` 内无同名 token 重复；startup 入口文件内无重复。
- **`--workbench-*` / `--background` 等「在 renderer 里又出现一次」不是重复**：那是 `.workbenchShell`、`[data-workbench-theme='…']`（light/classic/graphite/darcula）的**作用域内主题覆盖**，是 workbench 子树独立的多主题机制。`theme-light.css :root` 里的 `--workbench-*` 是给 **standalone 窗口（`.lightWindowRoot`，只覆盖了子集）** 兜底用的 fallback，不可删。

## 二、后续可做的清理（超出本轮范围 → 需改 className/值，留待专项）

均**不改**于本轮，因为要么是组件级 className/属性值大面积改动，要么有「视觉等价」风险：

1. **裸 magic 值 → 现有 token（组件 `.module.css` 属性值替换）**
   - `rgba(15, 15, 15, 0.09)` ≡ `var(--border)`；`rgba(15, 15, 15, 0.08)` ≡ `var(--input)`；`rgba(17, 17, 17, 0.04)` ≡ `var(--secondary)/--muted/--accent`。
   - 渲染端 `styles/**` 内出现多处（`0.08` 约 9 处、`0.09` 约 3 处等），但**大部分集中在 `entry/base/startup-part-1.css`、`startup-part-2.css` 的启动骨架**——这些刻意不依赖 token（在 React/token 级联就绪前渲染），**不应**改成 `var()`。
   - 只有 startup 之外的零散裸值值得改，量小、收益有限，且属组件属性改动，留待统一专项。

2. **`WorkbenchPage.module.css` 内重复的「light 编辑器调色板」整块**
   - `.workbenchShell` 基线块（约 168–195 行）与 `.lightWindowRoot`（约 3351–3378 行）有一段**逐字相同**的 `--workbench-editor-*` 定义（occurrence-match / caret / hover-* / diagnostic-* / font-size / line-height）。
   - 想收敛需把这段抽到一个共享 `:root` 分组并让两个选择器继承——但会改动级联，可能波及 workbench 各主题的覆盖顺序，**有视觉风险**，本轮不动。

3. **`:root` 里 `--workbench-active-soft` 的潜在 shadow（仅记录，非 bug）**
   - `theme-light.css:213` 定义 `color-mix(in oklab, var(--status-blue) 14%, var(--card))`，但 `.workbenchShell` 始终用 `var(--status-blue-surface)` 覆盖；二者**值不同**。`:root` 那份仅对 standalone 窗口生效。属设计差异，非重复，勿合并。

## 三、check 状态

- 未做改值编辑，基线即结论。`node scripts/package-scripts/run.mjs check:component-library` 通过（绿）。
- 完整 `bun run check`（lint + typecheck + 全量测试 + arch）未在本轮触发改动，故无回归面。

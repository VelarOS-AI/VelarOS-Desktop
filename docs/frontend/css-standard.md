# VelarOS 前端 CSS 与布局标准

> **决策记录（2026-05-31）**  
> 1. **Token 权威源**：`@velaros-ai/ui` 的 `src/styles/tokens/design-tokens.css`——该包住 **VelarOS-Platform 单仓**
>    （`../VelarOS-Platform/packages/ui/src/styles/tokens/design-tokens.css`）。`apps/desktop/src/renderer/src/index.css`
>    只做入口聚合，不再作为 token 定义处。arch-guard 已同时校验两处。
> 2. **Workbench 视觉域**：保留 `--workbench-*` IDE 域与现有观感；迁移时只把裸 px/hex 映射到 token 或 scoped workbench 变量，不引入新视觉语言。  
> 3. **IPC 注入**：hooks 层以 `*/ipc/**` effects 模块为边界；展示组件用 capabilities context 注入（见 `ChatToolRenderCapabilitiesProvider`）。  
> 4. **护栏**：R1–R6 按计划在 arch-guard 分批启用；存量违规走 baseline 或逐步偿还。

## Token 分层

| 层级 | 前缀 | 定义位置 | 用途 |
| --- | --- | --- | --- |
| 语义色 | `--background`、`--foreground`、`--border` | `design-tokens.css` `:root` | 全局表面与文字 |
| 状态色 | `--status-*` | 同上 | badge、告警、指标 tone |
| UI 基础 | `--ui-font-*`、`--ui-radius-*`、`--ui-space-*`、`--ui-control-height-*` | 同上 | 间距、圆角、字号、控件高度 |
| 视觉域 | `--workbench-*` | 同上 + workbench 根 scope | IDE / 编辑器域 |
| 组件局部 | `--summary-tone` 等 | 仅组件 module 内 | 不得跨域复用 |

## 禁止与推荐

- **迁移硬约束**：重构、抽 feature、收口 utils/hooks 时 **不得改变页面视觉与布局**（像素级一致）。仅允许移动文件/分层；CSS 数值替换须保证 computed style 不变；布局原语替换须产出相同 DOM 结构或等价 class。
- **禁止** feature/page `*.module.css` 中裸 `#hex`、裸 `\d+px`（豁免：`0`、`1px` 描边、`@velaros-no-tailwind` 文件）；**存量迁移须先补等价 token 再替换**，不得因语义名不同而改色。
- **推荐** 间距用 `var(--ui-space-*)` 或 Tailwind gap 工具类；圆角用 `var(--ui-radius-*)`；字号用 `var(--ui-font-*)`。
- **推荐** 状态色用 `var(--status-green)` 等，不用 `rgb(34, 197, 94)`。
- 每个 CSS Module 首行：`@reference "../../../index.css";`（按深度调整）。
- 动态 class：`const cx = StyleUtils.bindCx(styles)`，禁止 TSX 内联 `style={{}}` 除动态布局（如 flex 比例）。

## 布局原语（page / feature 壳层必用）

**UI 组件库**（`@velaros-ai/ui`）：`Stack`、`Inline`、`Flex`、`Grid`、`Center`、`Panel`、`Card`、`ScrollArea`、`Title`、`Text`、`Paragraph`、`List`、`Separator`；产品壳层：`AppShell`、`BusinessSurface`、`SettingsCard`、`SettingsRow`、`SettingsSection`、`ActionCard`、`CompactToolRow`。

**规则**：page / feature presentation 的壳层、工具栏、表单区、列表头用原语；裸 `div/span/button` 仅限叶子节点、第三方适配或动态尺寸。

## 页面分层

```text
pages/MemoryPage.tsx          → useMemoryPageModel + MemoryPagePresentation
features/memory/
  hooks/useMemoryPageModel.tsx
  MemoryPagePresentation.tsx
  components/…
  models/…
  index.ts
```

页面文件只做路由入口与 model 注入，不写 stats builder、不写 IPC。

## 视觉域隔离

- 主窗口（Chat、Settings、Memory、Shell）：只用 `--ui-*` 与语义 token。
- Workbench：在 `.workbenchRoot` / `.workbenchShell` 下可用 `--workbench-*`。
- 主窗口 CSS **不得**引用 `--workbench-*`。

## 相关文档

- [renderer-rules.md](../renderer-rules.md)
- [frontend-development.md](../frontend-development.md)
- [refactor/frontend-refactor-plan.md](../refactor/frontend-refactor-plan.md)

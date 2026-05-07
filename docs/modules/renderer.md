# Renderer

## 模块范围

- 代码目录：`src/renderer/src/**`
- 上游：preload API、shared contracts
- 下游：用户界面、hooks、feature state
- 规则文档：[../renderer-rules.md](../renderer-rules.md)
- 相关测试：`src/test/renderer/**`

## 职责

- 展示桌面产品 UI。
- 管理 chat、workbench、dev console、settings 等页面状态。
- 消费 main 进程 stream event 和 IPC result。
- 维护 renderer-only UI 状态、组件和 hooks。

## 不负责

- 不直接依赖 `src/main/**`。
- 不推导 execution 业务状态。
- 不绕过 preload 调 IPC。
- 不把业务规则写进展示组件。

## 入口文件

- `src/renderer/src/main.tsx`
- `src/renderer/src/App.tsx`
- `src/renderer/src/pages/**`
- `src/renderer/src/hooks/**`
- `src/renderer/src/features/**`
- `src/renderer/src/components/**`
- `src/renderer/src/styles/**`

## 目标分层

```text
pages
  -> features/<feature>
  -> components/business/<domain>
  -> components/ui
  -> styles/tokens
```

- `pages/**`：路由入口和页面组合，不承载长期业务编排。
- `features/**`：单一业务体验的状态模型、action helper、view model 和局部复杂交互。
- `components/business/**`：跨页面复用的业务组件库，接受 view model 或 shared DTO，不直接调用 preload。
- `components/ui/**`：无业务语义的基础控件和布局原语。
- `hooks/**`：跨 feature 复用的 renderer-only 状态和副作用。
- `styles/**`：CSS Module；全局 token 来自 `index.css`，视觉域 token 来自对应 scope。

## 视觉域

- 主窗口域覆盖 Chat、Settings、Dev Console 和 shell，使用 `--ui-*` token。
- 编辑器域覆盖 Workbench，使用 workbench 根节点下的 `--workbench-*` token。
- 两个视觉域可以在密度、圆角、选中态和工具栏高度上不同，但不得互相引用对方的专属 token。
- Workbench 复用基础 UI 组件时，通过 scope、density 或 tone 适配，不复制一套行为不一致的控件。

## 组件库方向

- 后续新增 dev-only 组件库页面，集中展示 `components/ui/**`、`components/business/**`、视觉域和 token。
- 组件库示例使用 fixtures，不接真实 IPC。
- 新增长期组件需要提供公开出口、示例状态和使用说明。
- 业务组件优先沉淀 session、workspace、git、tool result、model settings、memory、editor 等跨页面语义。

## 主流程

```text
page/component
  -> hook / feature model
  -> preload API
  -> IPC
  -> stream/result
  -> renderer state reducer
  -> component render
```

## 扩展点

- 新页面：走 pages/config/router，再按 feature 收敛状态。
- 新业务状态：优先放 feature model 或 hook，不逐层散落 props。
- 新 stream 展示：同步 shared event、renderer state reducer、组件。
- 新业务组件：先确认是否跨页面复用；跨页面放 `components/business/**`，单 feature 留在 feature 内。
- 新视觉域：先写 token scope 和文档，再落组件。
- 新跨端数据：先更新 shared/preload/IPC 合同，再接 renderer view model。

## 测试锚点

- `src/test/renderer/hooks/**`
- `src/test/renderer/features/**`
- `src/test/renderer/utils/**`

## 常见风险

- 组件承担过多状态转换。
- renderer 自己猜 execution 生命周期。
- 样式文件重名或 UI 文案覆盖布局。

## 文档同步触发点

修改页面结构、核心 hook、stream state、workbench/dev console/chat 交互或 renderer 架构时，同步本文档、[../renderer-rules.md](../renderer-rules.md) 和对应专题文档。
修改组件库、视觉域、token 分层或前后端并行边界时，同时同步 [../refactor/frontend-refactor-plan.md](../refactor/frontend-refactor-plan.md) 和 [../refactor/refactor-thread-contract.md](../refactor/refactor-thread-contract.md)。

# src/test/support

App 级（Bun runner）共享测试支撑：helper、factory、fake、fixture。

约束：

- 只服务 `src/test/**` 的 App 测试，**不跨发布边界**。各发布型 package 的测试支撑留在
  `packages/*/test/`，不要从这里共享，以免把可独立发布的包耦合到 App-only 工具。
- Agent eval 的跨切支撑在 `tests/eval/support/`，不放这里。
- 保持零业务依赖、可组合；优先扩展已有 helper 而不是为单个用例新建。

## 组件渲染测试（reactDom.tsx）

- 渲染测试从 `../../support/reactDom` 引入 `render` / `fireEvent` / `cleanup` / `changeTextValue`，
  **不要直接 import `@testing-library/react`**（RTL 模块加载期绑定 document，会与 happy-dom
  注册产生时序竞争）。
- 受控输入写值用 `changeTextValue(node, value)`（绕过 React value tracker 去重）。
- CSS/CSS Module 由 `src/test/setup/bunCssModuleMock.ts`（bunfig preload）以「键名即类名」mock。
- 需要文案的组件用 `StaticI18nProvider`（`@/i18n`）包裹，固定 locale、不依赖偏好上下文。
- 示例：`src/test/renderer/components/renderErrorBoundary.render.test.tsx`、
  `chatInteractionCards.render.test.tsx`。

# 前端架构升级与组件库准备计划

> 本文件记录 renderer 重构主线。它不是一次性重写计划，而是约束后续每次小步改动朝同一方向推进。
> 并行协作规则见 [refactor-thread-contract.md](./refactor-thread-contract.md)，后端主线见 [backend-refactor-plan.md](./backend-refactor-plan.md)。

## 现状判断

当前 renderer 已经具备基础工程骨架：

- `components/ui/**` 已有 Button、Dialog、Select、Tabs、Panel 等基础组件。
- `components/shell/**` 承载主窗口壳层。
- `components/chat/**`、`components/settings/**`、`features/workbench/**` 承载业务体验。
- `index.css` 已经沉淀一批 `--ui-*` 全局 token。
- `WorkbenchPage.module.css` 已经开始形成独立的 `--workbench-*` 编辑器视觉域。

主要问题不在于缺少组件，而在于组件、变量、窗口视觉域和使用说明还没有形成公开契约：

- 业务组件散在 feature 和 page 附近，复用入口不够明确。
- 组件能力主要靠读源码发现，缺少可视化目录和使用说明，容易产生黑盒感。
- 全局 token、组件局部 token、工作台 token 的边界还不够稳定。
- 主窗口和编辑器窗口已经出现两种界面气质，但隔离规则没有写成硬约束。
- 部分页面仍容易把视图、状态、IPC 结果归一化和业务动作混在一起。
- 前端重构将和后端重构并行，需要提前约定 shared / preload / IPC 的变更节奏。

## 目标形态

renderer 升级为企业级可接管架构：

```text
pages
  -> features/<feature>
  -> components/business/<domain>
  -> components/ui
  -> styles/tokens

features
  -> hooks / feature model
  -> preload API
  -> shared contracts
```

分层职责：

- `pages/**`：路由入口和页面组合，只做页面级装配。
- `features/**`：具体业务体验、状态模型、业务 hook 和局部复杂交互。
- `components/business/**`：跨页面复用的业务组件库，例如 session、workspace、tool result、git、model settings。
- `components/ui/**`：无业务语义的基础原语，只表达控件、布局、弹层、列表、表单。
- `components/shell/**`：主窗口导航、顶部栏和全局壳层。
- `styles/**`：CSS Module；全局 token 只在 `index.css`，视觉域 token 只在对应 scope 根节点。
- `hooks/**`：跨 feature 复用的 renderer-only 状态和副作用。
- `shared/**`：跨端 DTO、事件、常量和纯工具，不承载 UI 语义。

## 视觉域设计

主窗口和编辑器窗口可以是两套界面风格，但必须是两套明确的视觉域，而不是组件随处特判。

### 主窗口域

适用范围：

- Chat
- Settings
- Dev Console
- 常规 shell
- 普通业务面板

视觉基线：

- 低饱和、浅色、安静、偏产品化。
- 使用 `--ui-*` token 控制字号、圆角、控件高度、间距。
- 组件默认复用 `components/ui/**`。
- 页面不声明新的大范围主题变量，除非形成稳定业务域。

### 编辑器域

适用范围：

- Workbench 工程管理页。
- 独立 workbench 编辑器窗口。
- CodeMirror、文件树、Git diff、运行和终端工具窗口。

视觉基线：

- 类 IDE 的紧凑密度，参考 IntelliJ IDEA 浅色主题。
- 使用 `.workbenchRoot` 或等价根节点承载 `--workbench-*` token。
- 圆角、行高、工具栏高度、选中态要比主窗口更紧凑。
- 允许在编辑器域内覆盖基础 UI 组件的尺寸和色彩，但必须通过父级 scope 或组件 variant，不在 TSX 中散写 inline style。

### 隔离原则

- `--ui-*` 是跨 renderer 的基础设计 token，不直接塞入 workbench 专属颜色。
- `--workbench-*` 只在 workbench 根节点下生效，不污染 chat/settings。
- 主窗口组件不得直接依赖 `--workbench-*`。
- workbench 可以复用 `components/ui/**`，但通过 `density="compact"`、`tone="editor"` 或父级 scope 适配，不复制一套行为不一致的控件。
- 新视觉域必须先写文档、命名 token，再改组件。

## Token 分层

token 分三层管理：

| 层级 | 命名 | 位置 | 用途 |
| --- | --- | --- | --- |
| 全局语义 | `--background`、`--foreground`、`--border` | `index.css :root` | Tailwind theme 和基础语义 |
| UI 基础 | `--ui-font-*`、`--ui-radius-*`、`--ui-space-*` | `index.css :root` | 主窗口和基础组件通用尺寸 |
| 视觉域 | `--workbench-*`、后续 `--dev-console-*` | scope 根节点 | 特定产品域颜色、密度、状态 |

迁移规则：

- 新增 token 先确认是否已有同义 token。
- 组件内不新增一次性 token；只有跨同域多个组件复用时才抽 token。
- 颜色 token 用语义命名，不用 `--blue-1`、`--gray-2` 这类无上下文名称。
- 尺寸 token 用用途命名，不用 `--size-a`。
- 废弃 token 必须先查引用，再小步替换。

## 业务组件库

需要在应用内提供一套可见的业务组件库页面，解决“组件隐藏、只能读源码猜用法”的问题。

### 组件层级

```text
components/ui
  Button / IconButton / Input / Select / Dialog / Tabs / List / Panel

components/business
  session / workspace / git / tool-result / model / memory / editor

features
  chat / settings / devConsole / workbench
```

规则：

- `components/ui` 不引用 feature、preload、shared 业务 DTO。
- `components/business` 可以接受 shared DTO 或业务 view model，但不直接调 preload。
- `features` 负责取数、发起动作和拼装业务组件。
- 组件必须从目录 `index.ts` 暴露稳定入口。
- 组件 props 必须表达用户意图，不暴露内部 class 组合、IPC 字段或临时后端字段。

### 组件库页面

建议新增一个 dev-only 页面：

```text
/component-library
  基础组件
  业务组件
  视觉域
  Token
  交互状态
```

页面要求：

- 只在 `import.meta.env.DEV` 或 debug feature 开启时可见。
- 每个组件至少展示默认态、禁用态、加载态、错误态、空态、长文本态。
- 每个业务组件展示 props 示例、适用场景、禁止用法。
- 主窗口域和编辑器域必须分开展示，同一控件在两个域内的差异要可见。
- 不把组件库页面接入真实服务调用；示例数据用 fixtures。
- 组件库页面本身不成为业务组件依赖源。

### 使用说明

每个长期组件目录至少包含：

- `index.ts`：公开出口。
- `Component.tsx`：组件实现。
- `Component.module.css`：样式。
- `Component.examples.tsx` 或集中 fixture：组件库页面示例。
- 简短说明写在组件库注册表或同目录 README 中。

使用说明必须回答：

- 组件解决什么业务问题。
- 什么时候用它，什么时候不用它。
- 必填 props 和状态含义。
- 是否依赖主窗口域或编辑器域。
- 与后端/shared DTO 的关系。

## 状态与数据边界

renderer 重构时按下面顺序放置逻辑：

- 纯展示：`components/ui` 或 `components/business`。
- 单 feature 状态：`features/<feature>`。
- 跨 feature renderer 状态：`hooks/**` 或 context。
- 跨端协议：`shared/**`。
- 业务规则、权限、生命周期：main domain/service，不搬到 renderer。

页面组件不直接处理：

- IPC error 细节。
- 后端状态机推导。
- 文件路径安全规则。
- 工具权限决策。
- agent execution 生命周期。

## 与后端并行重构的契约

前端线程可以独立推进：

- 组件库、视觉域、token、页面结构。
- renderer-only hook 和 feature model 拆分。
- 组件 props 和 view model 收口。
- 组件库页面与 fixtures。

前端线程必须和后端线程同步：

- `src/shared/**` DTO、事件和常量变更。
- `src/preload/**` API 形状变更。
- IPC channel 新增、删除、改名。
- stream event 生命周期语义变更。
- workbench 文件、终端、搜索、Git 协议变更。

默认策略：

- 后端先提供稳定 DTO 或 adapter 兼容层，前端再接入。
- 前端先用 view model 包一层，不让页面直接绑定后端临时字段。
- shared 改动必须小步提交，同步更新 [../modules/shared-contracts.md](../modules/shared-contracts.md) 和 [../modules/ipc.md](../modules/ipc.md)。
- 不在同一 PR 同时做大规模视觉重构和 IPC 协议重构。

## 分阶段路线

### 阶段 0：准备与盘点

- 建立本文档和并行线程契约。
- 盘点 `components/ui/**`、`components/chat/**`、`components/settings/**`、`features/workbench/**` 中可沉淀的业务组件。
- 盘点 `index.css` 和 workbench 局部 token。
- 标记主窗口域与编辑器域的现有边界。

验收：

- 前端、后端线程都能从 refactor 文档找到彼此边界。
- 后续每个重构 PR 都能声明所属阶段和不触碰范围。

### 阶段 1：组件库骨架

- 新增 dev-only 组件库页面。
- 新增组件库 registry 和 fixtures。
- 先纳入 `components/ui` 的基础组件。
- 建立示例状态规范。

验收：

- 开发者不用读源码就能看到基础组件能力。
- 组件库页面不调用真实 IPC。

### 阶段 2：业务组件显性化

- 从 chat/settings/workbench 中提取跨页面复用组件到 `components/business/**`。
- 每个业务组件提供示例和使用说明。
- 页面改为组合业务组件和 feature hook。

验收：

- 页面不再直接堆大量原生布局和重复控件。
- 业务组件 props 不暴露后端临时字段。

### 阶段 3：Token 与视觉域收口

- 梳理 `--ui-*` 全局 token。
- 将 workbench 专属 token 收到稳定根 scope。
- 给基础 UI 组件补必要的 density / tone 变体。
- 消除组件内大面积硬编码尺寸和颜色。

验收：

- 主窗口和编辑器窗口风格可并存，但变量互不污染。
- 新增 UI 能明确选择视觉域。

### 阶段 4：Feature 状态拆分

- 大型页面按 feature model、action helper、view model 拆分。
- chat stream、workbench editor、settings data 等逻辑保持测试锚点。
- 页面只做路由、布局和状态注入。

验收：

- 一个 feature 的主流程能在少数入口文件内读完。
- 组件不直接承载 IPC 协议细节。

### 阶段 5：护栏自动化

逐步加强 `scripts/checkArchitecture.mjs`：

- 禁止 page 直接深层导入 feature 私有文件。
- 检查 `components/business/**` 不直接调用 preload。
- 检查 workbench token 不在非 workbench 样式中使用。
- 检查组件库 registry 覆盖新增长期 UI / business 组件。

## 第一批推荐改动

1. 新增 dev-only 组件库页面和 registry，只接入基础 UI 组件。
2. 将 session、workspace、git、tool result 这几类跨页面组件列为首批 `components/business` 候选。
3. 给 workbench 根节点和主窗口 shell 明确视觉域命名。
4. 梳理 `index.css` 中 `--ui-*` token，补充缺失的密度、状态和表单 token。
5. 为组件库页面准备主窗口域与编辑器域两套 fixtures。

每一步都必须保持行为不变，并同步 [../renderer-rules.md](../renderer-rules.md)、[../modules/renderer.md](../modules/renderer.md) 或对应专题文档。


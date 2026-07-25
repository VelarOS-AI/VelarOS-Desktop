# VelarOS Desktop 渲染层规则

> 本文件只放 `apps/desktop/src/renderer/**` 相关的硬性约束与协作约定。
>
> **速查**：命令、持久化摘要、`tsconfig` 别名与「CI 校验什么」见 [frontend-development.md](./frontend-development.md)。  
> 通用规则见 [rules.md](./rules.md)，工程组织说明见 [engineering.md](./engineering.md)。  
> Renderer 模块说明见 [modules/renderer.md](./modules/renderer.md)，AI 修改流程见 [harness/readme.md](./harness/readme.md)。
>
> 包位置提醒：下文 `packages/ui/**` 已随拆仓迁出至 ui 仓 `../VelarOS-UI/packages/ui`，本仓 `packages/` 下
> 已不含其源码，改动需去该 sibling 仓。

## 命名与文件名

- 渲染层组件使用 `PascalCase.tsx`
- 渲染层 hooks / utils 使用 `camelCase` 命名；无 JSX 用 `.ts`，含 JSX 用 `.tsx`
- 页面、组件、hooks、样式文件命名保持同一语义上下文，不混用临时命名

## 组件与样式

- 设置页、记忆/Skill 等业务 **弹窗内分组块** 与 **列表表格**：优先使用 `BusinessSurface`、`BusinessDataTable`，弹窗壳使用 `SettingsPanelDialog` 的 **`chroming="soft"`**；约定说明见 [ui-velar-surfaces.md](./ui-velar-surfaces.md)
- TSX 文件禁止直接写样式 class 和内联样式
- 每个组件对应 `组件名.module.css`
- `apps/desktop/src/renderer/src/styles/` 下禁止出现同名样式文件；按文件主名判定，忽略目录和扩展名，例如不允许同时存在两个 `Button.module.css`，也不允许 `Button.module.css` 与 `Button.module.scss`
- 样式目录按所属代码域归档：基础控件放 `styles/ui/**`，组件样式放 `styles/components/<layer>/<domain>/**`，feature 样式放 `styles/features/<feature>/**`，页面样式放 `styles/pages/**`
- CSS Module 首行必须写指向 `index.css` 的正确 `@reference` 路径
- 纯 CSS 动画、品牌标识或第三方库适配样式如果明确不使用 Tailwind，文件首行使用 `/* @velaros-no-tailwind */` 标识；带该标识的文件禁止写 `@reference` / `@apply`，按纯 CSS 资产特殊处理，不受 Tailwind 上下文要求约束
- 新增或重构 UI 时，默认必须延续当前已落地的 `VelarOS Desktop v1` 视觉基线；不要在未明确要求下引入新的视觉语言、不同密度体系或新的装饰风格
- 设计参考可以借鉴外部产品，但最终必须先对齐当前项目现有页面的字体、圆角、控件高度、留白、边框强度和阴影节奏
- 修改局部入口（例如顶部工具栏、聊天输入区、设置项）时，优先复用相邻区域已经使用的原语和样式语义，不做“只在新入口生效”的特殊视觉处理
- 全局字号、圆角、控件高度、页面/卡片内边距这类设计基础值，统一定义为 **`packages/ui/src/styles/tokens/design-tokens.css`** 中的 `--ui-*` token（经 `index.css` 导入）；不要在组件里大面积硬编码
- 圆角基线固定在全局 token 中统一管理；优先使用 `--ui-radius-overlay / panel / control / control-sm / chip / pill / round`，不要在组件里继续散写 `rounded-full`、`12px`、`16px`、`24px`
- `--ui-radius-round` 只用于真正需要圆形或胶囊端点的控件（如开关轨道、圆点）；其余组件默认从较小的圆角 token 中选择
- 动态 class 必须通过 `StyleUtils.bindCx(styles)` 返回的 `cx()` 拼接
- 页面、壳层、列表、工具栏、表单区优先使用 `ui/` 中的基础组件和布局原语，不在 page 级文件里直接堆大量原生 `div / span / button`；页面标题与段落说明优先使用 `Title` / `Paragraph`（或等价展示原语），避免仅在本页再写一套裸标题样式
- `ui/`、`business/`、`shell/`、`chat/`、`debug/` 这类组件目录必须提供 `index.ts` 作为统一出口；页面和同层模块优先从目录出口导入，不直接引用深层文件
- `components/ui` 根目录只保留 `index.ts`，基础组件实现按 `buttons`、`forms`、`layout`、`overlays`、`display` 分组
- 如果组件存在 `variant / size / tone / state` 这类明确的动态样式变体，统一使用 `cva(styles.base, { variants, defaultVariants })` 组织，不手写多层条件分支
- `cva` 里的变体值统一映射到 CSS Module key，例如 `styles.variantDefault`、`styles.sizeSm`，不要混入 Tailwind 字符串
- 优先复用现有 `ui/` 组件，不重复造轮子
- 引入第三方 UI 原语时，统一先包进 `components/ui/` 再暴露给业务层；页面、feature 组件不要直接依赖 Radix 等外部 UI 包
- 纯展示组件默认用 `memo()` 包裹
- 组件是否拆分以职责边界和可读性为准，不设固定行数硬限制；不要为了压行数机械拆文件

## 企业级分层

以下「根目录只保留入口 / 子目录按职责归档」等是 **团队协作约定**，便于导航与 code review；**`check:architecture` 不强制** 你必须把某个文件放进某层子目录。脚本仍会 enforced：导入边界、preload 使用边界、业务组件 catalog、settings / component-library 规则、**整树样式主文件名唯一**、token 作用域等（以脚本输出为准）。

- 页面只做路由、页面级组合和少量状态注入；长期业务逻辑必须收敛到 `features/**`、业务 hook 或业务组件
- **页面导入**：若 `features/<feature>/index.ts` 或 `components/<layer>/index.ts` 已导出所需符号，路由页优先走 barrel（`@features/chat` / `@/features/chat`、`@components/shell` 等），避免 `.../hooks/...` 深路径零散传播；启动或 chunk 边界敏感的页面 hook 以 `check:architecture` 提示的 canonical import 为准
- 基础控件放在 `components/ui/**`，不得引用 feature、preload 或业务 DTO
- 跨页面复用的业务组件放在 `components/business/**`，可以接受 shared DTO 或 view model，但不得直接调用 preload
- `components/business/**` 不得反向依赖 `components/chat`、`components/debug`、`components/settings`、`components/shell`、`features/**` 或 `pages/**`
- `components/business/**` 不得复用 shell/debug/chat 这类上层样式文件；长期业务样式必须归档到 `styles/components/business/<domain>/**`
- `components/settings/**` 只做 settings 页面壳、section 排版和表单/dialog 渲染；不得直接调用 preload IPC，必须走 `rendererIpc.<domain>` 对象表；不得直接读 `AppConfigProvider` / `useChatConfig`，不得承载 `useState / useEffect / useMemo / useCallback` 这类业务状态和 view model 组装
- Settings 数据读取、配置写入、IPC 调用、错误归一化和业务组件 view model 统一放在 `hooks/settings/**`
- `hooks/settings/**` 不得反向导入 `components/settings/**`；共享类型和展示模型放在 `components/business/<domain>` 或 hook-local helper 中
- 单 feature 内部组件优先留在 `features/<feature>` 或现有 feature 目录；确认跨页面复用后再晋升到 `components/business/**`
- `features/devWorkbench` 和 `features/workbench` 根目录只保留页面入口和 `index.ts`；内部组件、hooks、models、dev-workbench helper 和类型必须进入对应子目录
- `features/chat` 根目录只保留 `index.ts` 和说明文档；`features/componentLibrary` 根目录只保留页面入口和 `index.ts`
- `components/chat/conversation` 和 `components/chat/browser` 根目录不放具体实现；conversation 按 layout/cards/bubbles/actions/files/markdown/tools/models 分组，browser 按 chrome/panels/workspace 分组
- `components/business/**`、`components/ui/**` 和长期 feature 目录必须提供 `index.ts` 稳定出口
- `hooks/app`、`hooks/settings`、`hooks/chat` 根目录不放具体实现；按业务域、provider、runtime 或页面相邻职责进入子目录
- `utils/**` 必须按职责分目录，例如 `utils/chat/**`、`utils/tool/**`、`utils/browser/**`、`utils/workspace/**`、`utils/model/**`；不要把新的 renderer helper 继续堆回 `utils/` 根目录
- 业务组件 props 必须表达 UI 意图和业务状态，不把 IPC 字段、后端临时字段或内部 class 组合原样暴露给页面
- 页面和业务组件之间优先传 view model；不要让页面直接绑定不稳定 shared DTO 的深层字段
- 登记为 `active` 的业务组件必须落在 `components/business/<domain>`，并提供按 catalog id 推导的组件文件、domain `index.ts` 出口、`readme.md`、根 `components/business/index.ts` 出口和组件库示例

## 组件库与可见性

- dev-only 组件库页面位于 `/component-library`，用于展示基础组件、业务组件、视觉域、token 和交互状态；该入口必须保持 fixture-only，不接真实业务写入
- 单独浏览组件库使用 `bun run --cwd ../VelarOS-UI/packages/ui dev`；该命令归属 `@velaros-ai/ui` package（已随拆仓迁出至
  ui 仓 `../VelarOS-UI/packages/ui`），只启动 browser-only renderer server，不启动 Electron 主窗口
- 组件库应保持单组件文档结构：左侧分组/组件目录和中间全宽单组件文档；正文顺序为导入 → 适用场景 → 推荐用法（与真实源码路径一致的片段 + 实时预览；业务夹具同列）→ 通用用法（**仅**收录与推荐不重复的扩展；无内容则隐藏该节）→ Props/API，不把全部组件的统计、状态 badge 或契约表堆在同一页面
- 组件库页面框架文案必须接入 i18n；fixture 内部样例文案可以保留为开发样例数据，只有晋升为正式用户可见组件文案时才必须本地化
- 组件库必须支持无 Electron preload 的普通浏览器预览；该 preview 只能挂组件库所需 provider，不加载 ChatProvider/AppRuntime 或真实 IPC runtime
- 新增长期 `components/ui/**` 或 `components/business/**` 组件时，必须补组件库示例或登记待补项
- Feature-local 展示 contract 可以进入组件库 `Feature` 层，但不因此晋升为 `components/business/**`
- 组件库示例只使用 fixture，不直接调用真实 IPC 或修改真实用户数据
- 组件库 fixture 文件不得直接调用 preload IPC 或 `window.open`
- 每个长期业务组件必须说明适用场景、禁止用法、关键 props、状态语义和所属视觉域
- `bun run scripts:run check:architecture` 会检查业务组件 catalog 条目是否有组件库示例；`active` 条目还会检查组件文件、domain 出口、根公开出口和 README
- `bun run scripts:run check:architecture` 会检查 component-library fixture 文件不直接调用 preload IPC 或 `window.open`，并检查 no-preload preview 与 system config IPC guard 仍存在
- `bun run scripts:run check:architecture` 会检查 settings 组件是否保持 render-only，并禁止 `hooks/settings/**` 反向依赖 settings 组件
- 组件能力不能只隐藏在源码里；如果一个组件需要别人复用，就必须有公开出口和可读示例

## 视觉域与 token

- 主窗口域使用 `--ui-*` token，覆盖 Chat、Settings、Dev Console 和常规 shell
- 编辑器域使用稳定 scope 下的 `--workbench-*` token，覆盖 Workbench 工程管理页和独立编辑器窗口
- 主窗口组件不得依赖 `--workbench-*`
- Workbench 可以复用 `components/ui/**`，但紧凑密度和 IDE 风格必须通过父级 scope、组件 variant 或明确 token 实现，不在 TSX 中散写特殊样式
- 新增全局 token 必须放在 **`packages/ui/src/styles/tokens/design-tokens.css`**（`:root`）；新增视觉域 token 放在对应根节点 scope
- `bun run scripts:run check:architecture` 会检查 renderer 中使用的 `--ui-*` 是否已在 `index.css` 声明，并阻止非 workbench / component-library 文件消费 `--workbench-*`
- token 命名使用语义和用途，不使用无上下文的颜色编号或临时名称
- 大范围替换 token 前先查引用范围；废弃 token 必须小步迁移，不一次性扫全仓造成无关视觉漂移

## hooks 与状态

- hooks 选择顺序：`ahooks -> 项目 hooks -> 自己实现`
- React hooks 直接具名导入使用，例如 `useState`、`useEffect`、`useRef`；不要写 `React.useState`、`React.useEffect` 这类调用
- 渲染层内部的“可选值 / 缺省态”优先使用 `undefined` 表达，不在同一条前端接口上混用 `null | undefined`
- 只有在 React / DOM API 或 `shared` 合同已经明确要求 `null` 时，才保留 `null`
- 可选 prop / 可选字段不要写 `cond ? value : undefined` 或 `value ?? undefined`；优先用全局 `optionalWhen` / `toOptional`，归一到 `null` 时用 `toNullable`
- 运行时类型判断优先用全局语义 guard（如 `isString`、`isBoolean`、`isNonBlankString`、`isPresent`），避免在 renderer 业务代码里散写 raw `typeof` / loose nullish 比较
- 空字符串 / 空数组判断优先使用项目原型扩展（如 `isBlank`、`isEmpty`），三值 boolean / null 边界用 `isTrue` / `isNull`，不要在业务表达式里散写 `trim().length` 或 strict literal comparison
- 单属性可选对象字段用 `optionalWhen`，纯透传 helper 用别名导出；不要为了局部装配长期保留 conditional spread 或 trivial wrapper
- 渲染层不再使用 `useReactive`
- 多状态聚合优先使用 `useSetState`；需要恢复初始值时使用 `useResetState`
- 单值状态优先使用 `useState`、`useBoolean`、`useToggle` 这类更直接的 hook
- 组件和 hook 不直接调用原生 `setTimeout` / `clearTimeout` / `requestAnimationFrame` / `cancelAnimationFrame`；React 内部用 `useTimerScope`，模块级调度用 `TimerScope`，让待执行任务跟随生命周期释放
- 不要把同一语义下的状态、动作和派生值零散摊平成大量 props 逐层透传；能围绕同一功能合并的，优先合并为更稳定的对象或模块边界
- 不把 `Controller` 当成前端默认分层；功能优先留在对应页面、组件和同语义 feature hook 中
- 只有逻辑已经明显跨组件复用、脱离组件后边界更清晰，或页面本体确实承载不住时，才上提为共享 hook / helper
- 大型 hook（例如 `useChat`）必须优先把共享类型、session 持久化、trace/context 拼装、stream 事件 reducer 拆到独立模块，不把所有状态迁移细节继续堆在单个文件里
- 大型聊天 hook 的发送链、确认链和失败回滚也必须优先拆成独立 action helper，不把 `setState + runtime + trace + error` 这类重复状态迁移长期堆在 hook 本体里
- Chat 页面监听 custom event、跨窗口 draft handoff 或跨 feature action run 回写时，优先放进 `hooks/chat/**`、`features/chat/**` 或对应 feature hook，不把事件名、storage key 和 action lifecycle 直接散在页面里
- `components/chat/**` 不直接调用 preload；browser page stage、composer 系统设置、message actions、file-change actions 等副作用必须进入 `hooks/chat/**` 或 `features/chat/**`
- feature presentation 组件需要 IPC 时，优先经 feature hook、model adapter 或 `runtime/ipc/**` 接线；例如 Chat debug pane、Workbench Git diff preview 和 CodeMirror language service 不在 TSX 组件内直接 import `@/ipc`
- Chat composer 的 draft state、selector view model、queued draft、submit action 和页面级控件协议优先收敛到 `hooks/chat/**` / `features/chat/**`，页面只把 composer surface 放进对应 pane
- ChatInput 保持输入与展示组件定位，系统设置、权限跳转、持久化和跨窗口副作用必须进入 `hooks/chat/**` 或 feature action helper
- Chat conversation state、browser workspace stage、live trace summary、scroll key 和 preflight toast 这类 page-adjacent view model / side effect 优先收敛到 `hooks/chat/**`，页面只保留布局选择和组件接线
- Chat runtime 按 `runtime/models/**`、`runtime/effects/**`、`runtime/ipc/**`、专用 hook 和主流程 hook 拆分；workspace IPC、persistence IPC、session delete IPC、snapshot recovery、stream event reducer bridge、execution IPC、stream abort、rewind cleanup、prompt feature/runtime model 判断不直接堆回 `useChat.tsx` / `useChatPersistence.ts` / `useChatSessionActions.ts` / `useChatStreaming.ts` / `useChatExecutionActions.ts`
- Chat conversation 展示组件优先拆成纯 render model、角色 surface、内容块渲染、工具活动展示、附件展示和动作组件；路径 action view model 与 open/reveal 这类副作用接线优先放到 `hooks/chat/**`，不把 markdown 解析、工具聚合、IPC/全局消息副作用混回单个消息组件
- MessageBubbleActions 保持 render-only，问答记忆保存/撤销等副作用必须进入 `hooks/chat/**` view model
- SystemToolInstallSuggestionCard 保持 render-only，系统工具安装副作用必须进入 `hooks/chat/**` view model
- MessageFileChangeSummary 保持 render-only，文件变更 preview/open/rollback/restore 副作用必须进入 `hooks/chat/**` view model
- ChatPage 不直接导入 `components/chat/**`、browser portal/window 组件或 ChatWindow 样式；这些 chat/window/surface 组合必须经 `features/chat/**` 暴露
- 能放到现有 hook / util 的逻辑，不直接堆进页面组件
- 组件内状态以最小必要为原则，不把服务层编排逻辑搬进渲染层

## 边界约束

- 渲染层不得直接依赖 `main`
- 渲染层只通过 preload 暴露的 API 与主进程通信
- 跨端共享类型、常量和纯工具统一从 `apps/desktop/src/shared/` 获取
- 页面组件不直接承载 IPC 协议细节和后端错误归一化逻辑
- 前端重构不得静默改变 shared DTO、renderer IPC contract、IPC channel 或 stream event 语义；需要变更时按 [refactor/thread contract](./refactor/refactor-thread-contract.md) 走共享合同
- 后端合同尚未稳定时，renderer 先用 view model 或 adapter 隔离临时字段，不把临时协议扩散进组件树

## 文档同步

- 修改 renderer 页面结构、核心 hook、feature model、stream state 或长期交互规则时，同步 [modules/renderer.md](./modules/renderer.md)
- 修改前端命令、路径别名、持久化摘要或与 `check:architecture` 对齐的说明时，同步 [frontend-development.md](./frontend-development.md)
- 修改 workbench、dev-workbench、chat persistence 等专题体验时，同步对应专题文档
- 修改跨端协议时，同时同步 [modules/ipc.md](./modules/ipc.md) 和 [modules/shared-contracts.md](./modules/shared-contracts.md)
- 修改前端重构方向、组件库策略、视觉域策略或前后端并行边界时，同步 [refactor/frontend-refactor-plan.md](./refactor/frontend-refactor-plan.md) 和 [refactor/refactor-thread-contract.md](./refactor/refactor-thread-contract.md)

## 交互与可维护性

- 交互逻辑优先围绕用户任务组织，不把视图层写成协议中转站
- 复杂页面优先拆为 page / section / panel / item 这类稳定层次
- 页面和业务组件优先就近收敛本功能，不为了“分层完整”额外抽一层 controller / facade
- 不为了短期赶工在页面里堆匿名大函数和一次性条件分支
- 如果一次改动会影响现有界面观感，先以“保持当前风格稳定”为默认目标，而不是顺手把它改成另一套审美

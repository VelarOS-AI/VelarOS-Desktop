# VelarOS Desktop 渲染层规则

> 本文件只放 `src/renderer/**` 相关的硬性约束。  
> 通用规则见 [rules.md](./rules.md)，工程组织说明见 [engineering.md](./engineering.md)。

## 命名与文件名

- 渲染层组件使用 `PascalCase.tsx`
- 渲染层 hooks / utils 使用 `camelCase` 命名；无 JSX 用 `.ts`，含 JSX 用 `.tsx`
- 页面、组件、hooks、样式文件命名保持同一语义上下文，不混用临时命名

## 组件与样式

- TSX 文件禁止直接写样式 class 和内联样式
- 每个组件对应 `组件名.module.css`
- `src/renderer/src/styles/` 下禁止出现同名样式文件；按文件主名判定，忽略目录和扩展名，例如不允许同时存在两个 `Button.module.css`，也不允许 `Button.module.css` 与 `Button.module.scss`
- CSS Module 首行必须写指向 `index.css` 的正确 `@reference` 路径
- 新增或重构 UI 时，默认必须延续当前已落地的 `VelarOS Desktop v1` 视觉基线；不要在未明确要求下引入新的视觉语言、不同密度体系或新的装饰风格
- 设计参考可以借鉴外部产品，但最终必须先对齐当前项目现有页面的字体、圆角、控件高度、留白、边框强度和阴影节奏
- 修改局部入口（例如顶部工具栏、聊天输入区、设置项）时，优先复用相邻区域已经使用的原语和样式语义，不做“只在新入口生效”的特殊视觉处理
- 全局字号、圆角、控件高度、页面/卡片内边距这类设计基础值，统一定义为 `src/renderer/src/index.css` 中的 `--ui-*` token；不要在组件里大面积硬编码
- 圆角基线固定在全局 token 中统一管理；优先使用 `--ui-radius-overlay / panel / control / control-sm / chip / pill / round`，不要在组件里继续散写 `rounded-full`、`12px`、`16px`、`24px`
- `--ui-radius-round` 只用于真正需要圆形或胶囊端点的控件（如开关轨道、圆点）；其余组件默认从较小的圆角 token 中选择
- 动态 class 必须通过 `StyleUtils.bindCx(styles)` 返回的 `cx()` 拼接
- 页面、壳层、列表、工具栏、表单区优先使用 `ui/` 中的基础组件和布局原语，不在 page 级文件里直接堆大量原生 `div / span / button`
- `ui/`、`shell/`、`chat/`、`debug/` 这类组件目录必须提供 `index.ts` 作为统一出口；页面和同层模块优先从目录出口导入，不直接引用深层文件
- 如果组件存在 `variant / size / tone / state` 这类明确的动态样式变体，统一使用 `cva(styles.base, { variants, defaultVariants })` 组织，不手写多层条件分支
- `cva` 里的变体值统一映射到 CSS Module key，例如 `styles.variantDefault`、`styles.sizeSm`，不要混入 Tailwind 字符串
- 优先复用现有 `ui/` 组件，不重复造轮子
- 引入第三方 UI 原语时，统一先包进 `components/ui/` 再暴露给业务层；页面、feature 组件不要直接依赖 Radix 等外部 UI 包
- 纯展示组件默认用 `memo()` 包裹
- 组件是否拆分以职责边界和可读性为准，不设固定行数硬限制；不要为了压行数机械拆文件

## hooks 与状态

- hooks 选择顺序：`ahooks -> 项目 hooks -> 自己实现`
- React hooks 直接具名导入使用，例如 `useState`、`useEffect`、`useRef`；不要写 `React.useState`、`React.useEffect` 这类调用
- 渲染层内部的“可选值 / 缺省态”优先使用 `undefined` 表达，不在同一条前端接口上混用 `null | undefined`
- 只有在 React / DOM API 或 `shared` 合同已经明确要求 `null` 时，才保留 `null`
- 渲染层不再使用 `useReactive`
- 多状态聚合优先使用 `useSetState`；需要恢复初始值时使用 `useResetState`
- 单值状态优先使用 `useState`、`useBoolean`、`useToggle` 这类更直接的 hook
- 不要把同一语义下的状态、动作和派生值零散摊平成大量 props 逐层透传；能围绕同一功能合并的，优先合并为更稳定的对象或模块边界
- 不把 `Controller` 当成前端默认分层；功能优先留在对应页面、组件和同语义 feature hook 中
- 只有逻辑已经明显跨组件复用、脱离组件后边界更清晰，或页面本体确实承载不住时，才上提为共享 hook / helper
- 大型 hook（例如 `useChat`）必须优先把共享类型、session 持久化、trace/context 拼装、stream 事件 reducer 拆到独立模块，不把所有状态迁移细节继续堆在单个文件里
- 大型聊天 hook 的发送链、确认链和失败回滚也必须优先拆成独立 action helper，不把 `setState + runtime + trace + error` 这类重复状态迁移长期堆在 hook 本体里
- 能放到现有 hook / util 的逻辑，不直接堆进页面组件
- 组件内状态以最小必要为原则，不把服务层编排逻辑搬进渲染层

## 边界约束

- 渲染层不得直接依赖 `main`
- 渲染层只通过 preload 暴露的 API 与主进程通信
- 跨端共享类型、常量和纯工具统一从 `src/shared/` 获取
- 页面组件不直接承载 IPC 协议细节和后端错误归一化逻辑

## 交互与可维护性

- 交互逻辑优先围绕用户任务组织，不把视图层写成协议中转站
- 复杂页面优先拆为 page / section / panel / item 这类稳定层次
- 页面和业务组件优先就近收敛本功能，不为了“分层完整”额外抽一层 controller / facade
- 不为了短期赶工在页面里堆匿名大函数和一次性条件分支
- 如果一次改动会影响现有界面观感，先以“保持当前风格稳定”为默认目标，而不是顺手把它改成另一套审美

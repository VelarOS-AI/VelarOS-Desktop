# VelarOS Workbench 产品解耦架构

## 决策

VelarOS Workbench 的终局是与 VelarOS Desktop 并列的第一方独立产品，而不是 Desktop 内部页面，
也不是装载到 Desktop renderer 中的资源插件。两款产品共同以 VelarOS Kernel 为核心，通过版本化
API 使用执行、会话、能力、权限、记忆、工作区状态与事件流。

当前阶段先在同一仓库完成逻辑边界和可替换适配器；只有当 Workbench 不再 import Desktop 内部实现、
可以独立构建并通过 Kernel 合约测试后，才拆成独立仓库与独立发行线。

## 目标结构

```text
VelarOS Desktop ── Kernel SDK / Local RPC ──┐
                                            ├─ VelarOS Kernel
VelarOS Workbench ─ Kernel SDK / Local RPC ─┘

CodeGraph / 语言服务 / 调试器 / 文档能力
                    └─ Capability Provider ── VelarOS Kernel

@velaros/ui / 后续 VelarOS 组件库
                    ├─ VelarOS Desktop
                    └─ VelarOS Workbench
```

Kernel 必须是会话、execution、能力、权限、记忆和共享状态的唯一运行时 owner。Desktop 与
Workbench 不得分别直接打开同一份 Kernel 数据库，也不得复制一套权限或执行状态机。

## 仓内边界

### Workbench 产品项目

- `packages/workbench/**`：Workbench 的独立项目边界、构建配置和公开 contracts；领域模型、产品控制器
  与产品 UI 按依赖方向迁入这里,宿主为 `apps/workbench` 独立应用。
- Desktop 侧迁移残留已清零（2026-07-24 执行片 2）：`apps/desktop/src/renderer/src/features/workbench/**`
  与 `apps/desktop/src/renderer/src/runtime/workbench/**` 已整体删除,desktop 对 `@velaros/workbench`
  依赖清零；聊天页项目区由 `features/codeViewer/**` 轻量代码查看侧边栏承载（纯读,非 workbench 产品件）。
- 产品代码只访问 `@velaros/workbench/host` 暴露的语义端口，不直接 import Desktop renderer IPC。

### Kernel 与宿主

- `WorkbenchKernelPort`：当前承接 project、workspace、session 与 settings 调用。现阶段由
  renderer IPC 适配；后续替换为版本化 Kernel SDK / Local RPC。
- `WorkbenchShellPort`：窗口、文件选择、系统打开等产品宿主能力。它不进入 Kernel core。
- `WorkbenchLocalizationProvider`：产品文案与 locale 的组合端口。Desktop 通过 adapter 注入现有
  i18n，独立产品可以注入自己的语言包和偏好实现。
- `WorkbenchProductRuntimeProvider`：承接 default editor、Git 和模型选择等响应式宿主配置投影；
  Desktop adapter 从自身 Context 注入，Workbench 产品不再直接 import Desktop config provider。
- `WorkbenchChatProvider`：把宿主 Chat runtime 投影为项目会话、会话列表、产品动作和宿主渲染的
  Session Surface；Workbench 不读取 Desktop chat store、Agent Surface 或 Composer 私有类型。
- `@velaros/browser-composition`：定义受控浏览器的 active/page/activation token 与宿主渲染协议；
  Desktop stage、WebView 和 Browser controller 只存在于 `apps/desktop/src/renderer/src/runtime/browser/**`。
- chat/browser 等高频响应式状态使用显式组合 Provider，不塞入 `WorkbenchHost` 全局单例。
- 新的 Workbench 功能不得绕过端口直接调用 Desktop main service、renderer store 或裸 IPC。

### 共用组件库

- `@velaros/ui` 负责设计令牌、基础控件和不依赖产品状态的 VelarOS 产品组件。
- `BusinessCascadingMenu` 与 `TopBarControlFrame` 已迁入 `@velaros/ui/product/**`，Desktop 和
  Workbench 分别注入自己的数据、路由与动作后进行组合，不再复制视觉壳层。
- 后续 VelarOS 组件库继续作为 Desktop 与 Workbench 的共同 UI 根基；两款产品组合共享组件，
  不互相 import 对方的页面或 feature 实现。
- Agent 会话面板、权限确认、执行时间线等跨产品业务 UI，只有在状态模型改为 Kernel 合约且不依赖
  Desktop store 后，才上提为共享业务组件（例如未来的 `agent-ui` 层）。
- Workbench Chat Panel 已进入 `@velaros/workbench/components/chat/**`；Desktop 只注入样式 contract、
  通知宿主和 Session Surface。Browser stage 仍是宿主实现，不进入产品组件库。
- Workbench 编辑器布局、项目树交互和自动写入视觉仍属于 Workbench 产品，不为复用而下沉。

## 迁移阶段

### Phase 1：仓内依赖倒置

- 建立可独立 typecheck/build 的 `@velaros/workbench` 项目。
- 收口 Workbench 对 Desktop IPC 的直接依赖。
- 建立 Workbench Host/Kernel 端口与 Desktop adapter。
- 用架构检查阻止新的反向依赖。
- 明确共享 UI 与产品专属 UI 的所有权。

### Phase 2：Kernel 合约化

- 把 session、execution、workspace、capability、policy、memory 和 event stream 变成版本化 Kernel API。
- Workbench 不再读取 Desktop chat store 或 config provider；Desktop 也通过相同 API 使用 Kernel。
- Kernel 由单实例本地服务持有状态，产品只持有客户端状态。

### Phase 3：独立构建

- 在 monorepo 中生成独立 Workbench 应用产物和应用入口。
- Desktop 只保留发现、启动、deep link 和账户交接。
- Workbench 可独立启动、更新和回滚，不要求 Desktop renderer 同版本发布。

### Phase 4：独立仓库与发行

- Workbench 只依赖已发布的 Kernel SDK、VelarOS 组件库和明确的 capability contracts。
- 建立 Kernel / Workbench 兼容矩阵、合约测试、独立签名公证和发布流程。
- 满足下方完成标准后再迁移 Git 历史与仓库所有权。

## 分仓完成标准

- Workbench 产品源码不存在 `apps/desktop/src/main/**`、Desktop renderer store、Desktop 页面或裸 IPC import。
- 删除 Desktop 内的 Workbench 产品代码后，Desktop 仍能构建并使用 Kernel。
- Workbench 可以连接测试 Kernel，创建项目会话、运行 execution、处理审批并恢复状态。
- Desktop 与 Workbench 同时运行时，共享会话、记忆和权限状态由 Kernel 串行化，不直接共享数据库句柄。
- 共享组件来自版本化 VelarOS 组件库，没有复制组件源码或跨仓相对路径。
- Kernel API 与 UI 组件库都有兼容版本和自动化合约测试。

## 当前限制

`WorkbenchKernelPort` 已改为只依赖 `@velaros/core` 的 Kernel contracts，不再引用 Desktop
`RendererIpcApi`。项目、文件、Git、命令、终端会话、布局、快捷键、偏好、评论、代码图谱、Action、
AI 修改归档与完整编辑器领域模型已经迁入独立包；main 与 renderer 共用的语言服务目录也归属
`@velaros/workbench`。Workbench feature 对 Desktop i18n 的直接依赖已经清零，统一通过
`WorkbenchLocalizationProvider` 注入；编辑器样式通过显式 class contract 由宿主组合，不再反向导入
Desktop CSS Module。偏好、快捷键、布局、表面状态、历史读取和项目同步等 11 个 React 产品控制器
已经迁入 `packages/workbench`；Workbench 对 Desktop config provider 的直接依赖也已清零，改由
`WorkbenchProductRuntimeProvider` 注入。通用 `usePointerResize` 同时进入 `@velaros/ui`。

Desktop chat runtime 已经通过 `WorkbenchChatProvider` 投影，Workbench 私有会话、AI 修改归档、
Chat change preview 和 Chat Panel 不再直接读取 Desktop chat hooks/store。受控浏览器已经通过独立
`@velaros/browser-composition` 投影，Workbench model/UI 不再持有
`ChatBrowserWorkspaceSurfaceModel`、Browser stage 或 Desktop browser components。架构守卫会阻止
上述依赖重新进入产品层。

当前剩余工作收缩为其余 renderer 产品 UI/复合 hooks 的物理迁移，以及独立 Workbench 应用入口；
这些完成后才进入物理分仓与独立发行阶段。

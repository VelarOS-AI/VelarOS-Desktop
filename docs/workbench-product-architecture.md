# VelarOS Workbench 产品边界

## 当前决策

VelarOS Workbench 已从 VelarOS Desktop 单源硬切，物理源码与发行入口位于 sibling 仓
`../VelarOS-Workbench`。它是与 Desktop 并列的第一方独立 IDE 产品，不是 Desktop 内部页面、
renderer 插件或可被 Desktop import 的组件包。

两款产品共同以 VelarOS Kernel 为运行时根基，并通过版本化 SDK / Local RPC 复用执行、会话、
能力、权限、记忆、工作区状态与事件流。Kernel 是这些状态的唯一 owner；两个产品不得分别直接
打开同一份 Kernel 数据库，也不得复制权限或执行状态机。

```text
VelarOS Desktop ─── Kernel SDK / Local RPC ───┐
                                              ├─ VelarOS Kernel
VelarOS Workbench ─ Kernel SDK / Local RPC ───┘

@velaros-ai/ui
    ├─ VelarOS Desktop
    └─ VelarOS Workbench
```

## 物理归属

- Workbench 独立应用：`../VelarOS-Workbench/apps/workbench/**`
- Workbench 产品包：`../VelarOS-Workbench/packages/workbench/**`
- Workbench 独立构建、测试、打包与发行配置：`../VelarOS-Workbench/**`
- Desktop 不包含 `apps/workbench/**`、`packages/workbench/**`，也不依赖或 import
  `@velaros-ai/workbench`。

## Desktop 保留的项目面

Desktop 只保留聊天页里的轻量项目侧边栏及其必要 backend：

- `apps/desktop/src/renderer/src/features/codeViewer/**`：文件树、只读文件查看、搜索及预览扩展；
- `apps/desktop/src/renderer/src/features/chat/surfaces/ChatProjectWorkspaceStage.tsx`：聊天页项目侧栏装配；
- `apps/desktop/src/renderer/src/features/chat/surfaces/ChatCommandConsoleSurface.tsx`：聊天页一次性命令控制台；
- `apps/desktop/src/main/workspace/project/**`：目录读取、只读文件读取、搜索、一次性命令运行与
  既有 CodeGraph 同步；
- `Workspace_Project*` IPC：所有请求都携带 `sessionId + projectRoot`，main 侧用已知用户根校验
  会话与项目绑定。

这组能力属于 Desktop 的 chat/project surface，不是 Workbench 的裁剪版。它不提供保存、重命名、
格式化、补全、交互终端、Git IDE 面板、本地历史查看或语言插件下载。agent 自身的 workspace
编辑工具、代码导航和 CodeGraph 能力仍由 Kernel/工具链负责，不由轻量侧栏接管。

## Workbench 产品职责

完整编辑器、Git、交互终端、运行配置、语言服务、AI 补全、行内评论、历史与项目欢迎页只存在于
`../VelarOS-Workbench`。Workbench 产品代码通过自己的 host/composition ports 接入 Kernel 与系统
能力，不反向 import Desktop main service、renderer store、页面、CSS Module 或裸 IPC。

Workbench 与 Desktop 可以共同消费 `@velaros-ai/ui` 及稳定 Kernel contracts，但不得互相 import
产品 feature。共享组件只有在状态模型已成为宿主无关契约时才进入共享 UI 包。

## 架构棘轮

Desktop 的 `workbench-product-boundary` 检查必须持续保证：

1. 本仓不存在 `apps/workbench`、`packages/workbench` 或 Desktop 内的 workbench runtime 目录；
2. Desktop 源码不存在 `@velaros-ai/workbench` import；
3. 聊天页轻量项目面仍有项目侧栏、文件树和 main `workspace/project` service；
4. `ProjectSurfaceService` 不暴露写文件、重命名、删除、格式化、补全或 IDE 终端类方法。

Workbench 独立仓必须独立完成 typecheck、lint、产品边界测试、构建、语法资源打包及 Electron
unpacked smoke；其发布、签名、公证和版本线不再由 Desktop 仓承担。

## 下一阶段

- 把两款产品的 Kernel 接线从 sibling 开发依赖稳定到版本化 SDK / Local RPC；
- 建立 Kernel / Desktop / Workbench 兼容矩阵和跨仓合约测试；
- 为 Workbench 建立独立签名、公证与发布流水线；
- 在会话权威迁入 Kernel 后，再实现 Desktop 到独立 Workbench 的显式跨应用唤起。

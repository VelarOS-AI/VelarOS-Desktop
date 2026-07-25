# VelarOS 包抽取地图

> 2026-07-25 终裁：旧版把 `agent-runtime` 改名为 `@velaros/kernel`、把 Model/Workspace/
> System/Office/Computer 一起并入 Kernel 的抽取计划已废止。当前归属以
> [生态仓库拓扑](./ecosystem-repo-topology.md) 为准。

## 已完成的抽取

| 所有者仓库 | 包 |
| --- | --- |
| VelarOS-Kernel | core、agent-protocol、agent-runtime、kernel-protocol、kernel-sdk、kernel-host、kernel-service |
| VelarOS-Workspace | workspace（含 `/agent` 可选子路径） |
| VelarOS-Capabilities | computer-runtime、computer-tools、system-tools、office-tools、cli |
| VelarOS-Model | model-runtime |
| VelarOS-Browser | browser-runtime、browser-core、browser-tools、browser-composition |
| VelarOS-Memory | memory、knowledge、memory-adapter-kernel |
| VelarOS-UI | ui、conversation-ui 及 UI 相关独立包 |
| VelarOS-Workbench | Workbench 产品与其产品组合包 |

## 仍留在 Desktop 的内容

- Electron 生命周期、窗口、托盘、更新、签名与安装包；
- main/preload/renderer 和 IPC transport；
- Desktop 产品状态与各能力 adapter；
- `packages/ipc` 和 Desktop 架构检查；
- 聊天页中的轻量项目侧边栏。

完整 Workbench、Workspace 实现、模型实现、设备工具、Browser、Memory 和 UI 组件源码均不在
Desktop 中维护。

## 新代码归属

- Core 契约、Agent loop/context/tool execution：VelarOS-Kernel。
- 文件/项目事务、Workspace module 与可选 Agent 工具适配：VelarOS-Workspace 的单一
  `@velaros-ai/workspace` 包；Agent 适配从 `/agent` 子路径导入。
- Computer/System/Office/CLI：VelarOS-Capabilities。
- Provider 与模型请求：VelarOS-Model。
- 浏览器、记忆、UI、Workbench：各自所有者仓库。
- Electron 或产品交互装配：VelarOS-Desktop。

跨界新增代码必须先定义端口或 module descriptor，再由产品装配；禁止通过复制源码、深路径 import
或 sibling alias 绕过发布边界。

## Intake 与发布门

每个独立包必须满足一包一义、host 中立、显式依赖、无本地链接、边界输入一次解析、状态单一所有者，
并通过 build、typecheck、lint、包内测试、架构门、真实 frozen install 和 publish dry-run。

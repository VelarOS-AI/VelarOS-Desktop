# VelarOS 包抽取地图

> **状态：现行**。回答一个问题——**新写的代码该落哪个包**。
>
> **2026-07-30 实况修正**：按领域分仓的抽取计划已两次被推翻。2026-07-25 终裁废止了
> 「`agent-runtime` 改名 `@velaros/kernel` + Model/Workspace/System/Office/Computer 并入 Kernel」；
> 2026-07-29 四仓判决（[kernel-contract.md](./kernel-contract.md) §15 原则五）进一步废止了
> **按领域分仓**本身：平台侧七仓（Kernel / Agent / Core / Capabilities / Model / Memory / UI）
> **已并入 VelarOS-Platform 单仓并 bundle 归档**，同时发生**合包 + subpath 分区**改名。
> 包身份与旧名对照以 [生态仓库拓扑 §2](./ecosystem-repo-topology.md) 为准，本文只管归属判据。

## 1. 抽取现状（一句话）

**抽取已经完成，剩下的不是"抽哪些包"，而是"新代码落哪个包"。** 所有 host 无关的能力都住
`../VelarOS-Platform/packages/**`，Desktop 只剩宿主壳。

| 层 | 包 | 位置 |
| --- | --- | --- |
| Kernel 库 | `@velaros-ai/core`（含 `./kernel` abi/contracts/host/protocol/runtime）、`@velaros-ai/kernel-serve`、`@velaros-ai/kernel-client` | `Platform/packages/{core,kernel-serve,kernel-client}` |
| Agent 主干 | `@velaros-ai/agent`（`./protocol` `./chat-stream`） | `Platform/packages/agent` |
| 能力 mod | `@velaros-ai/browser`、`@velaros-ai/computer`、`@velaros-ai/model`、`@velaros-ai/memory`、`@velaros-ai/game`、`@velaros-ai/html-artifacts` | `Platform/packages/<name>` |
| 能力 mod（capabilities 子目录） | `@velaros-ai/workspace`、`@velaros-ai/system-tools`、`@velaros-ai/office-tools`、`@velaros-ai/cli` | `Platform/packages/capabilities/<name>` |
| UI | `@velaros-ai/ui`（`./primitives` `./product` `./conversation` `./styles` `./i18n`） | `Platform/packages/ui` |

## 2. 仍留在 Desktop 的内容

- Electron 生命周期、窗口、托盘、更新、签名与安装包；
- main / preload / renderer 与 IPC transport（`packages/ipc`）；
- Desktop 产品状态与各能力 adapter（装配层，不是能力实现）；
- 产品壳独家解释的 mod `ui` 节（设置分区 / 壳 UI 三轴 / 渲染三档梯，见
  [desktop-agent-mod-wiring.md](./desktop-agent-mod-wiring.md)）；
- Desktop 自持的架构检查（`packages/arch-guard-velaros`）与聊天页轻量项目侧边栏。

完整 Workbench、Workspace 实现、模型实现、设备工具、Browser、Memory 与 UI 组件源码**均不在
Desktop 中维护**。

## 3. 新代码归属判据

- **认识领域词汇的不进 core**（kernel-contract §15.4 裁决三）：类型或行为里出现"聊天/回合/
  工具结果/压缩/工作区/记忆"就不属于内核基础层；只认识"模块/能力/权限/事件/状态/引用/错误"的才留。
- Agent loop / 上下文治理 / 会话权威 / 九轴注册机 → `@velaros-ai/agent`。
- 文件与项目事务、Workspace module 与可选 Agent 工具适配 → `@velaros-ai/workspace`；
  Agent 适配从 `/agent` 子路径导入。
- Browser / Computer / System / Office / CLI / Game → 对应能力包的 `/tools`、`/runtime` 分区。
- Provider 与模型请求 → `@velaros-ai/model`。
- Electron 或产品交互装配 → 本仓 `apps/desktop/**`。

**能力进入产品只有一条路**：Agent 主干的注册机与 seams（§15 原则二，不存在绕过主干的注入路）。
跨界新增代码必须先定义端口或 module descriptor 再由产品装配；禁止复制源码、深路径 import
或 sibling alias 绕过包边界。

## 4. Intake 与发布门

每个包必须满足一包一义、host 中立、显式依赖、无本地链接、边界输入一次解析、状态单一所有者，
并通过 build、typecheck、lint、架构门与 Platform 全量 `check`。

**发布节奏已改判**：Platform 是**单版本火车**（内部包不各自发版，整体按里程碑打一个版本），
npm 发布只在里程碑发生、服务对象是外部 mod 开发者的 SDK；内部跨包走 workspace 直连，
**不再有"每包独立 publish dry-run"这道门**（[生态仓库拓扑 §4](./ecosystem-repo-topology.md)）。

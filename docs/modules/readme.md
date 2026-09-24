# 模块文档索引

> 本目录记录当前真实模块边界。Desktop 是多注册点产品壳：`src/main/**` 与
> `src/renderer/src/**` 保留 Host / Shell，官方业务统一住 `src/mods/<id>/**`，由 manifest、main、
> renderer contribution 注册点接入；host 无关核心统一来自 Platform `packages/**`。内置/外部共用
> 同一 Loader 与 registry，只在信任级和当前宿主可用轴上存在差异。
>
> **包位置提醒**：下表与各模块文档里的 `packages/<pkg>/**` 一律住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/**`）——Core、Agent、Model、Memory（含 `knowledge` / `adapter-kernel`
> 分区）、Browser、Computer、UI，以及 Project、System、Office、CLI（原 `packages/capabilities/` 子目录，2026-07-30 已提至顶层）；
> 它们按 **Platform 火车**协调发布，各包版本独立遵循 semver。下文 `packages/**` 路径指该仓内结构，本仓
> `packages/` 下不含其源码，只保留 `packages/ipc` 与 `packages/arch-guard-velaros`；Workbench 仍是
> sibling 仓 `../VelarOS-Workbench`。详见
> [../ecosystem-repo-topology.md](../ecosystem-repo-topology.md)。

## 核心运行时

| 模块                | 代码范围                                                                                                       | 文档                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 主进程启动与装配    | `src/main/platform/bootstrap/**`                                             | [bootstrap.md](./bootstrap.md)             |
| 官方 Mod 注册       | `src/mods/<id>/{identity.ts,manifest.ts,index.ts,main/{contribution,index}.ts,renderer/{contribution,index}.ts(x)}` + `src/mods/identityCatalog.ts` | [../mod-integration-guide.md](../mod-integration-guide.md) |
| IPC 与 preload 边界 | `src/main/*/Ipc.ts`、`src/main/platform/ipc/**`、`src/preload/**`                | [ipc.md](./ipc.md)                         |
| Host 应用服务门面   | `src/main/{chat,config,knowledge,model,tools}/**`；Memory Desktop adapter 属于 `src/mods/memory/main/**` | [services.md](./services.md)               |
| Agent runtime       | `src/main/agent/**`、`packages/agent/src/**`                                                      | [agent-runtime.md](./agent-runtime.md)     |
| 会话上下文控制 | `src/main/platform/application/state/ChatTurnContextFanIn.ts`、会话记忆偏好与交接 | [agent-context-controls.md](./agent-context-controls.md) |
| Agent reminders     | `packages/agent/src/reminders/**`                                                                              | [agent-reminders.md](./agent-reminders.md) |
| Team agent          | `src/main/legacy/execution/Runtime.ts`、`packages/agent/src/{kernel/dispatch,sub-agent,team}/**`          | [team-agent.md](./team-agent.md)           |
| 工具系统            | `src/main/tools/**`、`packages/agent/src/tool-library/**`、`packages/{project,system,office,computer,browser}/src/**` | [tools.md](./tools.md)                     |
| 模型运行时          | `src/main/platform/model/**`、`packages/model/src/**`                                                      | [model-runtime.md](./model-runtime.md)     |
| 事件总线            | `packages/agent/src/kernel/execution/ExecutionEventBus.ts`                                                     | [events.md](./events.md)                   |

## 能力层

| 模块               | 代码范围                                                                                                                                                                                          | 文档                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Execution          | `src/main/execution/**`、`packages/agent/src/{kernel/execution,execution}/**`                                                                                                        | [domain-execution.md](./domain-execution.md)                |
| Project            | `src/mods/project/main/**`、`src/mods/project/renderer/**`、`../VelarOS-Platform/packages/project/src/**`                                                  | [domain-project.md](./domain-project.md)                    |
| Memory / Knowledge | `src/mods/memory/{main,renderer}/**`、`src/main/legacy/knowledge/**`、`../VelarOS-Platform/packages/memory/src/**`（含 `knowledge/`、`adapter-kernel/` 分区） | [domain-memory.md](./domain-memory.md)                      |
| Web Search         | `src/mods/web-search/{main,renderer}/**`                                                                                                                                                | [../mod-architecture-blueprint.md](../mod-architecture-blueprint.md) |
| Office             | `src/mods/office/{main,renderer}/**`、`../VelarOS-Platform/packages/office/src/**`                                                                                                  | [renderer.md](./renderer.md)                                |
| Computer Use       | `src/plugins/computeruse/main/**`、`../VelarOS-Platform/packages/computer/src/**`；插件统一交付工具注册与 runtime                                        | [tools.md](./tools.md)                                      |
| Flagged Tasks      | `src/mods/flagged-tasks/{main,renderer}/**`；拥有 `task:flag`、问题账本、IPC 与 `flaggedTaskSuggestion` 对话建议卡                                      | [tools.md](./tools.md)                                      |
| System             | `src/mods/system/{main,renderer}/**`、`packages/system/src/**`                                                                                                      | [domain-system.md](./domain-system.md)                      |
| Browser runtime    | `src/mods/browser/{main,renderer}/**`、`packages/browser/src/{runtime,core,tools,composition}/**`                                                                   | [infrastructure-browser.md](./infrastructure-browser.md)    |
| Storage            | `src/main/storage/**`、feature storage 子目录                                                                                                                                        | [storage.md](./storage.md)                                  |
| Shared contracts   | `src/shared/**`、`packages/core/src/**`                                                                                                                                              | [shared-contracts.md](./shared-contracts.md)                |

系统状态、操作回执和跨域审查覆盖见 [系统语义与审查矩阵](../system-semantics-audit-2026-09-08.md)。

## 账号、能力与生命周期

| 模块 | 所有者与入口 | 语义 |
| --- | --- | --- |
| Cloud 账号与授权 | `src/main/platform/account/`、`src/main/platform/bootstrap/account.ts` | 快照和离线凭据绑定会话代次；账号变化控制后台准入；组装显式提供网络、凭据、设备与统计 |
| Desktop 更新 | `src/main/platform/updates/`、`src/main/platform/bootstrap/updates.ts` | 当前通道发布目录、原生更新器、本机产物转发与下载收尾 |
| 问题反馈 | `src/main/platform/feedback/`、`src/main/platform/bootstrap/feedback.ts` | 本机证据准备、日志限量读取、脱敏和确认后的单次提交 |
| 系统权限 | `src/main/platform/permissions/`、`src/main/platform/bootstrap/permissions.ts` | 麦克风、屏幕录制、辅助功能和通知设置交互；原生设施由宿主注入 |
| 本地转录 | `src/main/platform/speech/`、`src/main/platform/bootstrap/speech.ts` | 单任务转录、输入校验、原生执行、取消与文件收尾；Electron IPC 独立入口 |
| 资源插件 | `src/main/platform/resources/`、`src/main/platform/bootstrap/resources.ts`、`src/plugins/**` | 安装、启用和运行时就绪分别由对应 owner 负责 |
| Mod 生命周期 | `src/main/kernel/ModService.ts` | 启停、安装和更新排序；caller 租约跨停用失效 |
| Mod 权限 | `ModCapabilityBroker.ts`、`ModPermissionBroker.ts`、`src/main/storage/kernel/ModPermissionGrantStore.ts` | 能力调用校验 caller 身份、声明权限与当前撤销代次 |

## 产品侧与验证

| 模块                 | 代码范围                                                                                           | 文档                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Renderer Shell       | `src/renderer/src/**`；Mod UI 从 `src/mods/<id>/renderer/index.ts` 注册              | [renderer.md](./renderer.md) · 速查 [../frontend-development.md](../frontend-development.md) |
| Workbench / 项目侧栏 | Workbench：`../VelarOS-Workbench/**`；Desktop 轻量面：`src/mods/project/renderer/**`  | [workbench.md](./workbench.md) · [产品边界](../workbench-product-architecture.md)            |

## 使用规则

- 修改模块前先读对应文档的职责、入口和验证要求。
- 新增官方业务先建立完整 `src/mods/<id>` 骨架；空 main/renderer 轴也必须显式导出空 contribution，
  禁止内置专用装载旁路。当前官方闭集为 System / Project / Browser /
  Memory / Web Search / Office / Scheduled Tasks / Flagged Tasks / Image Generation / Video Generation，
  以 `src/mods/identityCatalog.ts` 为单源。
  正式发行是否携带可配置 Mod 只由 `resources/mods/release-mods.json` 决定，不能因源码存在
  而自动进入发行包。
- Memory / Web Search / Scheduled Tasks 的工具与 Skill、Office 的文件预览渲染器，以及
  Flagged Tasks 的 `task:flag`/账本/IPC/`flaggedTaskSuggestion` 对话卡，都以各自 manifest + bindings/contribution
  为唯一注册源。Computer Use 由 `computeruse` 插件统一注册工具、权限和 runtime；LanceDB、
  Claude Agent、ChatGPT 也只从插件目录按需安装。Agent Engines 与 `src/main/platform/cli/**`
  属于 Host。
- 新增长期模块时复制 [../harness/module-doc-template.md](../harness/module-doc-template.md)。
- 代码改变模块入口、职责、主流程、协议或验证要求时，同步更新对应文档。

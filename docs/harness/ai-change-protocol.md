# AI Change Protocol

## 边界速查

> 包位置提醒：Core 与 Agent 位于 `../VelarOS-Kernel`；Model 位于 `../VelarOS-Model`；
> Workspace、Browser 与设备工具位于 `../VelarOS-Capabilities`；
> `packages/browser-runtime/**` 指向 `../VelarOS-Capabilities/packages/browser-runtime`；
> Memory / Knowledge / Adapter 已迁出至 `../VelarOS-Memory/packages/<pkg>`。

| 问题 | 代码位置 |
| --- | --- |
| 跨端协议、事件、常量 | `apps/desktop/src/shared/**`、`packages/core/**` |
| Electron IPC、窗口/session 解析 | `apps/desktop/src/main/*/Ipc.ts`、`apps/desktop/src/preload/**` |
| 应用服务编排 | `apps/desktop/src/main/{chat,config,execution,knowledge,memory,model,devWorkbench,system,tools,workspace}/**` |
| Execution 生命周期/状态机 | `apps/desktop/src/main/execution/**`、`packages/agent-runtime/src/execution/**` |
| Agent loop/history/tool policy/team helper | `packages/agent-runtime/src/**`，main 装配在 `apps/desktop/src/main/agent/**` |
| LLM 可见工具契约 | `apps/desktop/src/main/tools/**`、`packages/*-tools/src/**` |
| 模型 provider/gateway | `packages/model-runtime/src/**` |
| Browser runtime | `../VelarOS-Capabilities/packages/browser-runtime/src/**` |
| Memory / Knowledge | `../VelarOS-Memory/packages/{memory,knowledge,memory-adapter-kernel}/src/**`；Desktop façade 在 `apps/desktop/src/main/{memory,knowledge}/**` |
| Workspace domain/storage / 聊天页轻量项目侧栏 | `apps/desktop/src/main/workspace/**`、`../VelarOS-Capabilities/packages/workspace/src/**`；完整 Workbench 只在 `../VelarOS-Workbench` |
| Renderer | `apps/desktop/src/renderer/src/**` |

## 修改流程

1. 先定位模块文档：`docs/modules/readme.md`。
2. 确认代码归属后再改文件，避免把通用逻辑塞回 main façade。
3. 改变模块入口、职责、主流程、协议或测试锚点时，同步模块文档。
4. 至少跑相关 typecheck / architecture check / 目标测试。

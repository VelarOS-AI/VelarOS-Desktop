# AI Change Protocol

## 边界速查

> 包位置提醒：所有 `@velaros-ai/*` 都住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/**`，单版本火车）。2026-07-29 并仓时发生**合包 + subpath 分区**
> 改名（`agent-runtime` → `agent`、`browser-*` → `browser/src/*`、`model-runtime` → `model`、
> `knowledge` / `memory-adapter-kernel` → `memory/src/{knowledge,adapter-kernel}`、
> `conversation-ui` → `ui/src/conversation`）；旧名对照见
> [ecosystem-repo-topology.md §2](../ecosystem-repo-topology.md)。
> 仍是独立仓的只有 `../VelarOS-Workbench`、`../VelarOS-Extension`、`../VelarOS-Cloud`、
> `../VelarOS-Website`、`../VelarOS-Arch-Guard`。

| 问题                                          | 代码位置                                                                                                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 跨端协议、事件、常量                          | `apps/desktop/src/shared/**`、`packages/core/**`                                                                                                              |
| Electron IPC、窗口/session 解析               | `apps/desktop/src/main/*/Ipc.ts`、`apps/desktop/src/preload/**`                                                                                               |
| 应用服务编排                                  | `apps/desktop/src/main/{chat,config,execution,knowledge,memory,model,system,tools,workspace}/**`                                                              |
| Execution 生命周期/状态机                     | `apps/desktop/src/main/execution/**`、`packages/agent/src/execution/**`                                                                                       |
| Agent loop/history/tool policy/team helper    | `packages/agent/src/**`，main 装配在 `apps/desktop/src/main/agent/**`                                                                                         |
| LLM 可见工具契约                              | `apps/desktop/src/main/tools/**`、Platform `packages/{project,development,system,browser,computer,office}/src/**`                                             |
| 模型 provider/gateway                         | `packages/model/src/**`                                                                                                                                       |
| Browser runtime                               | `../VelarOS-Platform/packages/browser/src/runtime/**`                                                                                                         |
| Memory / Knowledge                            | `../VelarOS-Platform/packages/memory/src/**`（`./knowledge`、`./adapter-kernel` 是同包分区）；Desktop façade 在 `apps/desktop/src/main/{memory,knowledge}/**` |
| Workspace domain/storage / 聊天页轻量项目侧栏 | `apps/desktop/src/main/workspace/**`、`../VelarOS-Platform/packages/project/src/**`；完整 Workbench 只在 `../VelarOS-Workbench`                               |
| Renderer                                      | `apps/desktop/src/renderer/src/**`                                                                                                                            |

## 修改流程

1. 先定位模块文档：`docs/modules/readme.md`。
2. 确认代码归属后再改文件，避免把通用逻辑塞回 main façade。
3. 改变模块入口、职责、主流程、协议或验证入口时，同步模块文档。
4. 至少跑相关 typecheck / `check:architecture`；动了 agent 链路先审计已有真实任务，确需模型验证时只跑一个不同的新任务，不再跑固定 `friction` 电池（本仓无单测层）。

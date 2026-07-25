# VelarOS Desktop 服务层规则

> 本文件约束 `apps/desktop/src/main/**`、`apps/desktop/src/preload/**`、IPC 和共享协议边界。模块职责见 [modules/readme.md](./modules/readme.md)。
>
> 包位置提醒：Core、Agent 与 Kernel 四包位于 `../VelarOS-Kernel`；Workspace、Computer、System、
> Office、CLI 位于 `../VelarOS-Capabilities`；Model 位于 `../VelarOS-Model`；Browser 位于
> `../VelarOS-Browser`。Memory / Knowledge /
> Adapter 位于 `../VelarOS-Memory/packages/<pkg>`，本仓只保留 `packages/ipc` 与架构门。详见
> [ecosystem-repo-topology.md](./ecosystem-repo-topology.md)。

## 命名与文件名

- `apps/desktop/src/main/**` 下除 `index.*` 外统一使用 `PascalCase.ts`。
- `apps/desktop/src/preload/**` 下除 `index.*` 外统一使用 `PascalCase.ts`。
- 服务、domain、runtime、store、helper、transport 使用清晰语义命名。
- 不使用 `Support`、`Manager2`、`NewXxx`、`TempXxx` 等弱语义名字。

## Main 层硬规则

- 有状态、负责编排或生命周期的核心模块优先使用 class。
- 不使用伪静态模块。
- 不默认使用 `getXxxService()` 惰性单例工厂。
- 不在构造函数默认参数里偷偷注入全局实例。
- 依赖装配放在 `apps/desktop/src/main/bootstrap/Composition.ts`。
- Feature façade 就地放在 `apps/desktop/src/main/{chat,config,execution,knowledge,memory,model,devWorkbench,system,tools,workspace}/**`。

## IPC / Shared 边界

- IPC channel 只在 `packages/ipc/src/channels.ts` 定义。
- IPC request / response / event contract 只在 `packages/ipc/src/contracts.ts` 绑定。
- IPC 业务 DTO 优先放在 `@velaros-ai/core` 或对应能力 package，`@velaros/ipc` 只负责跨进程 contract 聚合。
- Feature IPC handler 放在 `apps/desktop/src/main/*/Ipc.ts`；system 当前使用 `apps/desktop/src/main/system/Ipc.ts`。
- Service 不新增 `ipcMain.handle`。
- IPC adapter 继承 `IpcEndpoint`（`apps/desktop/src/main/ipc/Base.ts`），底层统一走 `@electron-toolkit/typed-ipc`。
- preload 侧 Electron IPC 原语统一走 `@electron-toolkit/preload` 的 `electronAPI.ipcRenderer`。
- 主进程 IPC adapter 的创建和注册顺序由 `apps/desktop/src/main/bootstrap/IpcAdapters.ts` 维护。
- preload 只做安全桥接。
- renderer 不直接依赖 `main`。
- `apps/desktop/src/shared/**` 不依赖 main 或 renderer。

## Tool / Agent 约束

- tool 只负责 schema、权限声明和调用 service/domain/runtime façade。
- tool 不直接拼 SQL。
- tool 不持有长期业务状态。
- tool 默认按功能分类组织，不直接把整包工具一次性暴露给模型。
- agent runtime 不直接依赖 renderer 视图状态。
- main 的 `AgentRunner` 只做宿主装配；通用 loop/helper 进入 `packages/agent-runtime`。

## 归属速查

| 问题                                            | 应落层级                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 跨端 IPC 协议、事件                             | `packages/ipc/src/**`                                                                             |
| 跨端常量、DTO、纯工具                           | `apps/desktop/src/shared/**`、`packages/core/**` 或对应能力 package                                            |
| Electron IPC、窗口/session 解析                 | `apps/desktop/src/main/*/Ipc.ts`、`apps/desktop/src/preload/**`                                                             |
| 应用服务编排                                    | `apps/desktop/src/main/{chat,config,execution,knowledge,memory,model,devWorkbench,system,tools,workspace}/**` |
| 通用 agent loop/history/tool policy/team helper | `packages/agent-runtime/src/**`                                                                   |
| 模型 provider/gateway/resolver                  | `../VelarOS-Model/packages/model-runtime/src/**`                                                  |
| memory/knowledge domain/storage/tools           | `../VelarOS-Memory/packages/{memory,knowledge}/src/**`                                  |
| browser runtime                                 | `packages/browser-runtime/src/**`                                                                 |
| workspace/system/office/computer 工具            | `../VelarOS-Capabilities/packages/<pkg>/src/**`                                                   |
| browser 工具与运行时                            | `../VelarOS-Browser/packages/<pkg>/src/**`                                                        |
| 文件、命令、数据库等 main 基础设施              | `apps/desktop/src/main/storage/**` 或 feature storage                                                          |
| 页面、组件、hooks、渲染状态                     | `apps/desktop/src/renderer/src/**`                                                                             |

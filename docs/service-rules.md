# VelarOS Desktop 服务层规则

> 本文件约束 `src/main/**`、`src/preload/**`、IPC 和共享协议边界。模块职责见 [modules/readme.md](./modules/readme.md)。

## 命名与文件名

- `src/main/**` 下除 `index.*` 外统一使用 `PascalCase.ts`。
- `src/preload/**` 下除 `index.*` 外统一使用 `PascalCase.ts`。
- 服务、domain、runtime、store、helper、transport 使用清晰语义命名。
- 不使用 `Support`、`Manager2`、`NewXxx`、`TempXxx` 等弱语义名字。

## Main 层硬规则

- 有状态、负责编排或生命周期的核心模块优先使用 class。
- 不使用伪静态模块。
- 不默认使用 `getXxxService()` 惰性单例工厂。
- 不在构造函数默认参数里偷偷注入全局实例。
- 依赖装配放在 `src/main/bootstrap/Composition.ts`。
- Feature façade 就地放在 `src/main/{chat,config,execution,knowledge,memory,model,selfIteration,system,tools,workspace}/**`。

## IPC / Shared 边界

- IPC channel 只在 `src/shared/constants/ipc.ts` 定义。
- IPC request / response / event DTO 按 feature 放在 `src/shared/types/**`。
- Feature IPC handler 放在 `src/main/*/Ipc.ts` 或 `src/main/system/ipc/**`。
- Service 不新增 `ipcMain.handle`。
- IPC adapter 继承 `IpcEndpoint`（`src/main/ipc/Base.ts`）。
- 主进程 IPC adapter 的创建和注册顺序由 `src/main/bootstrap/IpcAdapters.ts` 维护。
- preload 只做安全桥接。
- renderer 不直接依赖 `main`。
- `src/shared/**` 不依赖 main 或 renderer。

## Tool / Agent 约束

- tool 只负责 schema、权限声明和调用 service/domain/runtime façade。
- tool 不直接拼 SQL。
- tool 不持有长期业务状态。
- tool 默认按功能分类组织，不直接把整包工具一次性暴露给模型。
- agent runtime 不直接依赖 renderer 视图状态。
- main 的 `AgentRunner` 只做宿主装配；通用 loop/helper 进入 `packages/agent-runtime`。

## 归属速查

| 问题 | 应落层级 |
| --- | --- |
| 跨端协议、事件、常量 | `src/shared/**` 或 `packages/core/**` |
| Electron IPC、窗口/session 解析 | `src/main/*/Ipc.ts`、`src/main/system/ipc/**`、`src/preload/**` |
| 应用服务编排 | `src/main/{chat,config,execution,knowledge,memory,model,selfIteration,system,tools,workspace}/**` |
| 通用 agent loop/history/tool policy/team helper | `packages/agent-runtime/src/**` |
| 模型 provider/gateway/resolver | `packages/model-runtime/src/**` |
| memory/knowledge domain/storage/tools | `packages/memory-knowledge/src/**` |
| browser runtime | `packages/browser-runtime/src/**` |
| browser/workspace/system/office 工具 | 对应 `packages/*-tools/src/**` |
| 文件、命令、数据库等 main 基础设施 | `src/main/storage/**` 或 feature storage |
| 页面、组件、hooks、渲染状态 | `src/renderer/src/**` |


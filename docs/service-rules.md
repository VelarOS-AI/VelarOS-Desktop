# VelarOS Desktop 服务层规则

> 本文件只放 `src/main/**`、`src/preload/**`、IPC、共享协议边界相关的硬性约束。
> 通用规则见 [rules.md](./rules.md)，工程组织说明见 [engineering.md](./engineering.md)。
> 模块职责见 [modules/readme.md](./modules/readme.md)，AI 修改流程见 [harness/readme.md](./harness/readme.md)。

## 命名与文件名

- `src/main/**` 下除 `index.*` 外统一使用 `PascalCase.ts`
- `src/preload/**` 下除 `index.*` 外统一使用 `PascalCase.ts`
- 服务、domain、repository、runtime、store、helper、transport 统一使用清晰的语义命名
- 不使用 `Support`、`Manager2`、`NewXxx`、`TempXxx` 这类弱语义名字

## `main` 层硬规则

- 有状态、负责编排或生命周期的核心模块优先使用 `class`
- 不使用伪静态模块
- 不把核心能力写成 `static class`
- 不再默认使用 `getXxxService()` 这类惰性单例工厂
- 不在构造函数里用默认参数偷偷注入全局实例
- 依赖装配放到更外层的组合入口，显式传入构造函数
- `bootstrap` 是主进程对象图的唯一组合入口
- `service / domain / storage / tools` 默认只导出类或显式契约，不导出预装配全局实例

## IPC / Shared 边界

- 所有 IPC channel 只在 `src/shared/constants/ipc.ts` 中定义
- IPC request / response / event DTO 按 feature 放在 `src/shared/types/**`
- 新增 IPC handler 只放 `src/main/ipc/*IpcAdapter.ts`
- Service 不新增 `ipcMain.handle`，也不保留 `registerHandlers()`；IPC 注册统一放在 adapter
- IPC adapter 必须继承 `BaseIpcAdapter`；结果型通道使用 `handleResult`，只有明确不返回 `Result` 的 raw/stream 控制通道才使用 `handleRaw`
- 主进程 IPC adapter 的创建和注册顺序由 `src/main/bootstrap/MainProcessIpcAdapters.ts` 配置表维护
- preload 只做安全桥接，不承载业务规则
- 渲染层不得直接依赖 `main`
- 两端共用的类型、常量、工具统一放 `src/shared/`
- `src/shared/` 不依赖 `main` 或 `renderer`
- 新增 shared 类型优先从具体 feature 文件导入，不鼓励继续扩大 `@shared/types` 大桶依赖

## Tool / Agent 约束

- tool 只负责 schema、权限声明和调用 service/domain
- tool 不直接拼 SQL
- tool 不持有长期业务状态
- tool 不承载可被 IPC、team-agent 或 renderer 复用的复杂业务策略；这类逻辑应沉到 domain / infrastructure
- tool 默认按功能分类组织，不直接把整包工具一次性暴露给模型
- 模型先看工具地图，再按需开启额外工具分类
- agent runtime 不直接依赖 renderer 视图状态
- 编码类工具修改工作区后，必须保留 inspection / diff / verification 链路

## Storage / 基础设施约束

- `storage/core` 只放基础设施，不承载业务决策
- repository/store 默认只做数据读写和基础转换
- 向量检索、检索策略、重建策略放在 `domain`
- 不把路径、数据库、registry 做成隐藏全局入口

## 日志与错误

- 服务层日志默认使用全局 `Log.tag(...)`
- 不在业务代码里直接写文件日志或远程上报
- 应用错误优先使用统一错误模型，不直接把底层异常透传到 IPC

## 文档同步

- 修改 `src/main/**`、`src/preload/**`、`src/shared/**` 的长期行为时，先定位 [modules/readme.md](./modules/readme.md) 中的对应模块文档
- 改变模块职责、入口、主流程、协议、权限、状态机或扩展点时，同步对应 `docs/modules/*.md`
- 改变跨模块主路径时，同步 [architecture-map.md](./architecture-map.md)
- 改变后端瘦身方向时，同步 [refactor/backend-refactor-plan.md](./refactor/backend-refactor-plan.md)

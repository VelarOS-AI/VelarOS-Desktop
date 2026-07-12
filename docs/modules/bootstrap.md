# 主进程启动与装配

## 模块范围

- 代码目录：`src/main/bootstrap/**`
- 入口：`src/main/index.ts`

## 职责

- 创建主进程长生命周期对象图。
- 统一装配 service、runtime、storage、tool registry、agent runner 和 package providers。
- 负责 warmup、IPC adapter 注册和 dispose。
- 维护 Electron 主进程启动时的全局生命周期。

## 不负责

- 不写业务规则。
- 不写工具 schema。
- 不直接实现 SQL、文件读写、模型调用。
- 不把 feature runtime 反向导出成隐藏全局单例。

## 入口文件

- `Bootstrap.ts`：Electron app 启动流程。
- `Composition.ts`：对象图创建入口。
- `Services.ts`：service bundle 生命周期。
- `RuntimeTypes.ts`：runtime/service bundle 类型。
- `IpcAdapters.ts`：IPC adapter 创建和注册顺序。
- `FileLog.ts`：文件日志 transport。

## 主流程

聊天格式引导头的检查和必要迁移发生在 Electron ready 之后、`MainServices` 创建之前。格式落后时 `MainWindowManager` 只显示独立迁移加载页，`ChatStorageMigrationCoordinator` 完成本地转换、当前格式验收和原子切换后，才允许业务服务 warmup 与 renderer hydrate。详见 [chat-storage-migrations.md](../chat-storage-migrations.md)。

```text
src/main/index.ts
  -> Bootstrap.start()
  -> Composition.createServiceBundle()
  -> createWorkspaceRuntime() / createSystemRuntime() / createExecutionRuntime()
  -> Services.warmup()
  -> Services.registerHandlers()
  -> Services.dispose()
```

## 扩展点

- 新增长期 runtime：在对应 feature 的 `Runtime.ts` 中装配，并把类型接入 `RuntimeTypes.ts`。
- 新增 service：在 `Composition.createServiceBundle()` 中创建。
- 新增 IPC adapter：在 `IpcAdapters.ts` 配置表中加入。

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`

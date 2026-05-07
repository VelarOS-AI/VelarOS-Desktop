# 主进程启动与装配

## 模块范围

- 代码目录：`src/main/bootstrap/**`
- 入口：`src/main/index.ts`
- 相关测试：`src/test/main/bootstrap/**`

## 职责

- 创建主进程长生命周期对象图。
- 统一装配 service、domain、storage、tool registry、agent runtime。
- 负责 warmup、IPC adapter 注册和 dispose。
- 维护 Electron 主进程启动时的全局生命周期。

## 不负责

- 不写业务规则。
- 不写工具 schema。
- 不直接实现 SQL、文件读写、模型调用。
- 不把 feature runtime 反向导出成隐藏全局单例。

## 入口文件

- `MainProcessBootstrap.ts`：Electron app 启动流程。
- `MainProcessComposition.ts`：对象图创建入口。
- `MainProcessServices.ts`：service bundle 生命周期。
- `runtime/create*.ts`：按能力域创建 runtime。
- `runtime/MainProcessRuntimeTypes.ts`：runtime bundle 类型。

## 主流程

```text
src/main/index.ts
  -> MainProcessBootstrap.start()
  -> MainProcessComposition.createServiceBundle()
  -> createWorkspaceRuntime() / createSystemRuntime() / createExecutionRuntime()
  -> MainProcessServices.warmup()
  -> MainProcessServices.registerHandlers()
  -> MainProcessServices.dispose()
```

## 依赖边界

- 允许依赖 domain、storage、services、tools、agent、infrastructure。
- 只能在这里做跨模块装配。
- feature 模块不得反向依赖 bootstrap。

## 扩展点

- 新增长期 runtime 时，在 `runtime/createXRuntime.ts` 中装配。
- 新增 service 时，在 `MainProcessComposition.createServiceBundle()` 中创建。
- 新增 IPC adapter 时，在 `MainProcessServices.registerHandlers()` 中注册。

## 测试锚点

- `src/test/main/bootstrap/ElectronFileLogTransport.test.ts`
- `src/test/main/bootstrap/RendererCsp.test.ts`
- 架构边界：`bun run check:architecture`

## 常见风险

- 在 feature 模块里创建隐藏单例，会破坏对象图可读性。
- 在构造函数默认参数里偷偷创建依赖，会让测试和替换变困难。
- `createExecutionRuntime.ts` 已经较重，新增 agent 协作者时要优先考虑局部 factory。

## 文档同步触发点

修改启动链、runtime bundle、service bundle、warmup、dispose 或 IPC adapter 注册方式时，同步本文档和 [../architecture-map.md](../architecture-map.md)。


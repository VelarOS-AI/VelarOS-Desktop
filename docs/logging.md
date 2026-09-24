# VelarOS Desktop 日志手册

> 本文件只记录日志系统的用法、约定和扩展方式。  
> 日志实现位于 `@velaros-ai/core` 的 [packages/core/src/logger/index.ts](https://github.com/VelarOS-AI/VelarOS-Platform/blob/main/packages/core/src/logger/index.ts)，
> 并拆分在 `packages/core/src/logger/` 目录下；该包住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/core`）。

## 目标

VelarOS Desktop 当前使用的是一套结构化日志运行时（`@velaros-ai/core` 具名导出，非全局注入）。

这套日志的目标是：

- 统一主进程和渲染进程的写法
- 让模块默认拥有稳定的 `scope`
- 支持上下文透传
- 支持 transport 扩展
- 支持应用退出前 `flush / dispose`

## 默认用法

### 1. 具名导入 `Log`

`Log` 是 `@velaros-ai/core` 的**具名导出**（`export { Log } from './logger'`），调用点显式 import。
它**不是**全局注入——运行时全局注入已随 `core/extensions` 一并处决，`src/types/velaros-globals.d.ts`
现在只剩纯类型别名（`Nullable` / `LooseOptional` / `Nullish` / `PlainObject`）。

默认写法：

```ts
import { Log } from '@velaros-ai/core'
```

```ts
const log = Log.tag('MemoryService')

log.info('memory ready')
log.warn('embedding unavailable', { reason: 'missing_api_key' })
log.error('search failed', error)
```

### 2. 给日志带上下文

```ts
const log = Log.tag('ChatService', { feature: 'chat' })

log.info('send message', { windowId })
```

临时追加上下文：

```ts
const sessionLog = log.withContext({ sessionId })
sessionLog.info('stream started')
```

创建子作用域：

```ts
const log = Log.tag('AgentRunner')
const toolLog = log.child('ToolExecutor', { toolName })
toolLog.debug('tool start')
```

## 常用 API

### 消息级别

- `trace`
- `debug`
- `info`
- `success`
- `warn`
- `error`
- `fatal`

### 错误相关

#### `caught`

用于“异常已捕获，但需要按错误语义记录”的场景。

```ts
try {
  await runTask()
} catch (error) {
  log.caught('task failed', error, { taskId })
}
```

优先用在：

- `catch` 分支
- 需要把异常对象和业务上下文一起落日志

#### `check`

断言条件为真，否则抛 `LogAssertionError`。

```ts
log.check(config.apiKey, 'API Key 缺失', { code: 'API_KEY_MISSING' })
```

#### `ensure`

保证值非空，并返回收窄后的值。

```ts
const memory = log.ensure(result, 'memory not found', { code: 'MEMORY_NOT_FOUND' })
```

#### `fail`

主动抛出结构化日志错误，适合不可能分支或明确失败出口。

```ts
log.fail('unexpected task state', { code: 'INVALID_TASK_STATE' })
```

### 结构化事件

`event` 用于记录结构化事件，而不是普通文本消息。

```ts
Log.event('app_started', { version: '0.1.0' })
log.event('memory_upserted', { memoryId, chunkCount })
```

适合：

- 业务事件
- 埋点前的统一事件流
- 后续可分析的结构化记录

## 启动配置

### 主进程

主进程从 [src/main/platform/index.ts](../src/main/platform/index.ts) 进入启动组装：

- [ApplicationEnvironment.ts](../src/main/platform/bootstrap/runtime/ApplicationEnvironment.ts) 调用 `Log.configure(...)` 和 `Log.tryAddTransport(...)`，配置日志与 transport。
- [application.ts](../src/main/platform/bootstrap/runtime/ApplicationRuntime.ts) 在应用收尾时调用 `Log.dispose()`。

当前主进程默认挂了一个文件 transport：

- 文件机制：`@velaros-ai/core/logger/node` 的 `createFileLogTransport`，宿主注入路径、最低级别和记录筛选。
- 文件只持久化消息日志，不写入事件流水；开发环境从 `trace` 起写入，生产环境从 `warn` 起写入
- 文件按本地日期拆分：基础路径 `main.log` 会写成 `main-YYYY-MM-DD.log`
- 开发环境输出文件：项目根目录 `.velaros/data/logs/main-YYYY-MM-DD.log`
- 生产环境输出文件：`app.getPath('logs')/main-YYYY-MM-DD.log`
- 控制台输出会给级别加颜色，时间和 scope 使用灰色；文件日志仍保持纯 JSONL，不写入 ANSI 颜色码

### 渲染进程

渲染进程在 [src/renderer/src/main.tsx](../src/renderer/src/main.tsx) 中调用：

- `Log.configure(...)`

当前渲染进程默认只输出到 console，没有单独文件 transport。

## Transport 规则

日志扩展统一走 transport，不要把附加逻辑写进业务模块。

允许的扩展方式：

- 文件日志
- 内存日志
- 回调转发
- 后续埋点、远端上报

禁止：

- 在业务代码里手写 `fs.appendFile` 记日志
- 为了上报埋点在业务类里直接写 HTTP 请求
- 每个模块各自封一层“私有 logger 系统”

### 已有 transport

#### 回调 transport

适合把日志桥接到 UI 或调试面板。

```ts
Log.addTransport(createCallbackTransport({
  id: 'debug-panel',
  write(record) {
    // forward record
  },
}))
```

#### 内存 transport

适合本地调试和日志面板缓存。

```ts
const memoryTransport = createMemoryTransport({ limit: 300 })
Log.addTransport(memoryTransport)
```

#### Node 文件 transport

适合主进程本地落盘。

```ts
import { createFileLogTransport } from '@velaros-ai/core/logger/node'

Log.tryAddTransport(createFileLogTransport({
  filePath: '/path/to/main.log',
}))
```

上面的 `filePath` 是基础路径；transport 会按记录时间写入 `/path/to/main-YYYY-MM-DD.log`。每次提交立即固化为 JSONL，按提交顺序写入；单次失败后仍能继续写入，`flush` 报告尚未报告的失败，`dispose` 停止准入并等待已提交记录。开发态警告通知由 `ApplicationEnvironment` 独立投递给 Electron 窗口。

## 当前约定

### 1. 默认使用 `Log.tag(...)`

业务代码默认写法是：

```ts
const log = Log.tag('ModuleName')
```

### 2. 兼容层只保留给旧代码

当前仍然保留：

- `LoggerFactory`
- `loggerManager`

但这是兼容出口，不是新的首选写法。后续代码优先直接 import `Log`。

### 3. `scope` 命名规则

- 默认使用类名、服务名、模块名
- 不要使用含义模糊的 `Temp`、`Helper2`、`TestLog`
- 子作用域使用 `child(...)`，不要手写拼接层级字符串

推荐：

- `Main`
- `ChatService`
- `AgentRunner`
- `Tool:spawn_agent`

### 4. 什么时候用 `error`，什么时候用 `caught`

- 已经在错误分支里拿到异常对象：优先 `caught`
- 只是记录失败状态，没有异常对象：使用 `error`

### 5. 错误模型约定

日志系统不再维护一套独立于业务之外的错误基座。

当前约定：

- `AppError` 是项目唯一的结构化错误基类
- `LogError` / `LogAssertionError` 继承自 `AppError`
- `Logger.fail / check / ensure` 抛出的也是 `AppError` 体系错误
- IPC、`Result`、渲染层错误恢复统一继续以 `AppError` 为准

也就是说：

- 日志负责创建、记录、附带 `scope/context`
- 错误模型统一走 `AppError`
- 不再维护“业务错误一套、日志错误另一套”这种平行体系

### 6. 不直接写 `console`

所有业务日志都应该通过 `Log` 进入运行时，由 transport 决定输出位置。

## 后续扩展建议

如果要继续增强日志系统，优先沿着下面方向扩展：

1. 渲染进程日志面板
2. IPC 日志桥接
3. 内存 transport 调试页
4. 结构化事件上报适配器

不要优先做：

1. 在业务层散落埋点代码
2. 每个 feature 自己定义一套日志工具
3. 为了落盘直接侵入业务文件系统逻辑

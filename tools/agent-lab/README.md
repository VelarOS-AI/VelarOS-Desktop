# agent-lab — VelarOS 自迭代测试工作台

**agent-in-the-loop 层**：驱动真实运行的 VelarOS app（经 velar-hooks），让内部 agent 跑真实任务，
把它的**每一步执行 + 收到的完整数据 + 完整上下文**归档到磁盘，做覆盖/边界/上下文/记忆的量化验证。

区别于 `scripts/tools/`（单元级、直连 kernel、无真实模型）——这里跑的是端到端的真实 agent。

## 为什么持久化是核心

每个场景一跑就把全部可观测数据落盘到 `runs/<runId>/<scenarioId>/`：

- `transcript.json` — 会话消息（role/text/工具调用+结果）
- `debug-full.json` — **完整上下文**：系统提示词逐段全文、跳过的段及原因、召回记忆、
  全量消息与助手响应、允许工具全表、控制面账本（注意力路由/裁剪决策）、工具分配/规划 telemetry
- `events.json` — hook 事件流
- `metrics.json` — 抽取的量化指标（工具覆盖、probe 数、上下文指标）
- `result.json` — 断言结果

上下文丢失也能从 `runs/` 完整复原「后面发生了什么」。报告只读磁盘，不依赖内存。

## 用法

```bash
# 前置：VelarOS app 正在运行（bun dev）
bun tools/agent-lab/run.mjs --list           # 列出场景
bun tools/agent-lab/run.mjs                   # 跑全部
bun tools/agent-lab/run.mjs project-fix-bug   # 跑指定
```

结果：`runs/<runId>/report.md`（聚合报告）+ 每场景全量归档目录。

## 写场景

`scenarios/*.mjs`，default 导出一个场景对象或数组：

```js
export default {
  id: 'project-fix-bug',
  space: 'project',              // project|workbench|system|browser
  timeoutMs: 240_000,
  async setup({ scenarioDir }) {
    // 造测试项目/文件；返回 { projectRoot } 或 { sessionId }
    return { projectRoot: '/tmp/...' }
  },
  task: '给内部 agent 的任务消息',
  steps: [{ send: '追加消息' }, { input: '应答追问' }],   // 可选多步
  async assert({ sessionId, projectRoot }, capture) {
    // capture = { transcript, debug, events }；用 analyze.mjs 的纯函数抽信号
    return [check('测试通过', ...)]
  },
}
```

## 覆盖目标

工具全覆盖 · 上下文溢出 · 记忆召回 · 工具边界 · 错误处理 · 并发压力 · turn-context 投递 · 句柄召回。

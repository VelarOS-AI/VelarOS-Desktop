// 门面：执行观测域（宪章 §11 可观测性重构 / §14 执行账本）。
// span 数据契约单源在 `@velaros/kernel-protocol`（本域装配件直引其门面，非本地再定义）；本域 = 录制器 +
// 旁账本写入器 + 树投影 + **生产侧 scope 端口/账本工厂**，并把契约随门面转出便于消费面一处引入。阶段 B
// 已接生产接线：SoloLoop runner 产 run/turn/model span、ToolExecutor 产 tool span（经可选 `spanRecorder`
// 端口，缺省 no-op）。get_debug 重定向 / agent-lab 归档改读 span 账本 / UI 执行时间线随阶段 C 接。
export {
  parseSpanLedgerText,
  readSpanLedgerFile,
  serializeSpanLine,
  SPAN_LEDGER_LINE_SEPARATOR,
  type SpanLedgerReadResult,
} from './execution-ledger-file'
export {
  type ExecutionSpanScopeFactory,
  LedgerExecutionSpanScopeFactory,
  type LedgerExecutionSpanScopeFactoryDeps,
  type ModelSpanHandle,
  type ModelSpanOutcome,
  NOOP_TOOL_OPENER,
  type RunSpanScope,
  type ToolSpanHandle,
  type ToolSpanOpener,
  type ToolSpanOutcome,
  type TurnSpanScope,
} from './execution-span-scope'
export {
  buildExecutionSpanTree,
  type ExecutionSpanTree,
  type ExecutionSpanTreeNode,
  spanPathToRoot,
} from './execution-span-tree'
export {
  ExecutionSpanLedger,
  type SpanLedgerWarn,
} from './ExecutionSpanLedger'
export {
  type ExecutionSpanOutcome,
  ExecutionSpanRecorder,
  type ExecutionSpanRecorderDeps,
  type ExecutionSpanStart,
  OpenExecutionSpan,
} from './ExecutionSpanRecorder'
export type {
  ExecutionSpan,
  ExecutionSpanCategory,
  ExecutionSpanMetrics,
  ExecutionSpanStatus,
  MemorySpan,
  ModelSpan,
  PolicySpan,
  RunSpan,
  ToolSpan,
  TurnSpan,
} from '@velaros/kernel-protocol'
export {
  emptyExecutionSpanMetrics,
  ExecutionSpanCategorySchema,
  ExecutionSpanMetricsSchema,
  ExecutionSpanSchema,
  ExecutionSpanStatusSchema,
  MemorySpanSchema,
  ModelSpanSchema,
  PolicySpanSchema,
  RunSpanSchema,
  ToolSpanSchema,
  TurnSpanSchema,
} from '@velaros/kernel-protocol'

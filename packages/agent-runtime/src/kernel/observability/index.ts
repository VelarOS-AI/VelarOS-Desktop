// 门面：执行观测域（宪章 §11 可观测性重构 / §14 执行账本）。#37 阶段 A 薄垂直切片——
// span 模型 + 录制器 + 旁账本写入器 + 树投影，证明「工具调用 span 从执行侧发出 → 账本落盘 → 读回装配
// span 树」链路可行。尚未接宿主消费面（get_debug / agent-lab / UI 执行时间线随阶段 B 接线）。
export {
  parseSpanLedgerText,
  readSpanLedgerFile,
  serializeSpanLine,
  SPAN_LEDGER_LINE_SEPARATOR,
  type SpanLedgerReadResult,
} from './execution-ledger-file'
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
} from './execution-span'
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
} from './execution-span'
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

export * from './agent-capability'
export * from './constants/chatStorage'
export * from './constants/executionModes'
export * from './constants/promptFeatures'
export * from './constants/steps'
export * from './constants/typedFieldAsserts'
export * from './execution'
export * from './external-agent-bridge'
export * from './lease'
export * from './message'
export * from './mods'
export * from './observability'
export * from './product-surface'
export * from './session'
export * from './types'
export * from './version'

// 产品聊天流协议：终态判定、运行事件物化、事件到 IPC 的翻译，以及渲染进程的流消费
export { ChatStreamConsumer } from './stream/ChatStreamConsumer'
export { ChatStreamProtocol, chatStreamProtocol } from './stream/ChatStreamProtocol'
export type {
  AgentBridgeDispatch,
  AgentBridgeOutput,
  ChatStreamLifecyclePhase,
  ChatStreamLogEntry,
  ChatStreamTerminationReason,
  StreamObservabilityEntry,
  TerminalRuntimeExecutionAction,
} from './stream/types'

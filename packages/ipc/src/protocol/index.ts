export * from './constants/executionModes'
export * from './constants/promptFeatures'
export * from './constants/typedFieldAsserts'
export * from './types'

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

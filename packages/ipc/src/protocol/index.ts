export * from './constants/executionModes'
export * from './constants/promptFeatures'
export * from './constants/typedFieldAsserts'
export * from './types'

// 产品聊天流协议：终态判定、运行状态物化，以及渲染进程的流消费
export { ChatStreamConsumer } from './stream/ChatStreamConsumer'
export { ChatStreamProtocol, chatStreamProtocol } from './stream/ChatStreamProtocol'
export type {
  ChatStreamLifecyclePhase,
  ChatStreamLogEntry,
  ChatStreamTerminationReason,
} from './stream/types'

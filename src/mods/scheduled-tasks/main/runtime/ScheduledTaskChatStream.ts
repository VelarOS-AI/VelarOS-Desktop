import {
  unattendedTaskChatStream,
  type UnattendedTaskChatStreamSink,
} from '../../../../main/agent/unattended/UnattendedTaskChatStream'

/** @deprecated 新代码直接使用通用无人值守执行流窄口。 */
export type ScheduledTaskChatStreamSink = UnattendedTaskChatStreamSink

export const scheduledTaskChatStream = unattendedTaskChatStream

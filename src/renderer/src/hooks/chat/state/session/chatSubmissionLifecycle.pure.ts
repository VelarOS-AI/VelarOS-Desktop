import type { ChatSession } from '../../runtime/models/chatTypes'

/** 准备中的输入仍属于当前轮且未请求停止时，才允许启动后端执行。 */
export function isCurrentPreparedSubmission(
  session: ChatSession | undefined,
  submissionId: string
): boolean {
  return (
    session?.runtime.pendingSubmissionId === submissionId &&
    session.runtime.pendingSubmissionStopRequested !== true &&
    session.runtime.status === 'running'
  )
}

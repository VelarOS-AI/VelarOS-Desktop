import { Result } from '@velaros/core/result'
import type { ChatMessage } from '@velaros/core/types'

import { extractMessageFileChangeDescriptors } from '@utils/chat/messageFileChangeSummary.utils'
import { rendererIpc } from '@/ipc'

export function extractRollbackChangeIds(messages: readonly ChatMessage[]): string[] {
  const seen = new Set<string>()
  const changeIds: string[] = []

  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex]
    if (!message) continue

    const descriptors = extractMessageFileChangeDescriptors(message)
    for (let descriptorIndex = descriptors.length - 1; descriptorIndex >= 0; descriptorIndex -= 1) {
      const descriptor = descriptors[descriptorIndex]
      if (!descriptor) continue
      if (seen.has(descriptor.changeId)) {
        continue
      }

      seen.add(descriptor.changeId)
      changeIds.push(descriptor.changeId)
    }
  }

  return changeIds
}

export async function rollbackRemovedMessageFileChanges(
  sessionId: string,
  messages: ChatMessage[]
): Promise<void> {
  const rollbackChangeIds = extractRollbackChangeIds(messages)

  for (const changeId of rollbackChangeIds) {
    Result.unwrap(await rendererIpc.workspace.rollbackFileChange(sessionId, changeId))
  }
}

export async function deleteMemoriesAfterCheckpoint(
  sessionId: string,
  cutoffTimestamp: number
): Promise<void> {
  Result.unwrap(
    await rendererIpc.chat.deleteMemoriesAfterCheckpoint({
      sessionId,
      // member=session：会话即工作区，记忆 scope 用 sessionId。
      workspaceContextId: sessionId,
      cutoffTimestamp,
    })
  )
}

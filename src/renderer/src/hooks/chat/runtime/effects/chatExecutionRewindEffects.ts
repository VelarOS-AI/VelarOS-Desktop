import { Result } from '@shared/result'
import type { ChatMessage } from '@shared/types'
import { extractMessageFileChangeDescriptors } from '@utils/chat/messageFileChangeSummary.utils'
import { rendererIpc } from '@/ipc'

function extractRollbackChangeIds(messages: ChatMessage[]): string[] {
  const seen = new Set<string>()
  const changeIds: string[] = []

  for (const message of [...messages].reverse()) {
    for (const descriptor of [...extractMessageFileChangeDescriptors(message)].reverse()) {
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
      cutoffTimestamp,
    })
  )
}

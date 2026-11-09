import type { RendererIpcApi, RuntimeNoteContent, WorkspaceEntry } from '@velaros/ipc'

import { toOptional } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

type NotebookReader = Pick<RendererIpcApi['chat'], 'listWorkingNotes' | 'readWorkingNote'>

/** 分页读完当前笔记及其确定版本的正文；相同版本复用已读内容。 */
export async function readWorkspaceNotebook(
  reader: NotebookReader,
  sessionId: string,
  previous: readonly RuntimeNoteContent[],
  signal: AbortSignal
): Promise<RuntimeNoteContent[]> {
  const entries: WorkspaceEntry[] = []
  let after: Nullable<string> = null
  do {
    signal.throwIfAborted()
    const result = await reader.listWorkingNotes({ sessionId, after: toOptional(after), limit: 64 })
    signal.throwIfAborted()
    const page = Result.unwrap(result)
    entries.push(...page.items)
    after = page.nextAfter
  } while (after)

  const notes: RuntimeNoteContent[] = []
  for (const entry of entries) {
    const cached = previous.find(
      (note) =>
        note.entry.ref.sessionId === entry.ref.sessionId &&
        note.entry.key === entry.key &&
        note.entry.revision === entry.revision
    )
    if (cached) {
      notes.push({ ...cached, entry })
      continue
    }
    let text = ''
    let totalChars = entry.chars
    do {
      signal.throwIfAborted()
      const result = await reader.readWorkingNote({
        sessionId,
        key: entry.key,
        revision: entry.revision,
        offset: text.length,
        limit: 32000,
      })
      signal.throwIfAborted()
      const page = Result.unwrap(result)
      if (
        page.offset !== text.length ||
        page.entry.revision !== entry.revision ||
        (!page.text && text.length < page.totalChars)
      )
        throw new AppError('PROTOCOL', '工作笔记正文分页不连续')
      text += page.text
      totalChars = page.totalChars
    } while (text.length < totalChars)
    notes.push({ entry, text, totalChars, offset: 0 })
  }
  return notes
}

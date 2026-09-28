import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { RendererIpcApi, WorkspaceEntry } from '@velaros/ipc'

import { readWorkspaceNotebook } from '../../../../../src/renderer/src/utils/chat/workspaceNotebook'

void test('notebook reads all directory and body pages, retains archived notes, and refreshes changed versions', async () => {
  const entries: WorkspaceEntry[] = [true, false].map((resident, index) => ({
    key: `note-${index}`,
    title: `Note ${index}`,
    revision: 1,
    resident,
    ref: { sessionId: 'session', id: `ref-${index}` },
    chars: 40001,
  }))
  let reads = 0
  const reader: Pick<RendererIpcApi['chat'], 'listWorkingNotes' | 'readWorkingNote'> = {
    listWorkingNotes: async ({ after }) => ({
      ok: true,
      data: {
        items: [entries[after ? 1 : 0]!],
        nextAfter: after ? null : entries[0]!.key,
      },
    }),
    readWorkingNote: async ({ key, revision, offset = 0, limit = 32000 }) => {
      reads++
      const entry = entries.find((item) => item.key === key)!
      assert.equal(revision, entry.revision)
      const text = 'x'.repeat(40000) + revision
      return {
        ok: true,
        data: { entry, text: text.slice(offset, offset + limit), totalChars: text.length, offset },
      }
    },
  }
  const signal = new AbortController().signal
  const notes = await readWorkspaceNotebook(reader, 'session', [], signal)
  assert.equal(notes.length, 2)
  assert.equal(notes[1]!.entry.resident, false)
  assert.equal(notes[0]!.text.length, 40001)
  assert.equal(reads, 4)
  await readWorkspaceNotebook(reader, 'session', notes, signal)
  assert.equal(reads, 4)
  entries[0] = { ...entries[0]!, revision: 2 }
  const refreshed = await readWorkspaceNotebook(reader, 'session', notes, signal)
  assert.ok(refreshed[0]!.text.endsWith('2'))
  assert.equal(reads, 6)
})

void test('closing or switching the notebook discards an in-flight response', async () => {
  const controller = new AbortController()
  const reader: Pick<RendererIpcApi['chat'], 'listWorkingNotes' | 'readWorkingNote'> = {
    listWorkingNotes: async () => {
      controller.abort()
      return { ok: true, data: { items: [], nextAfter: null } }
    },
    readWorkingNote: async () => {
      throw new Error('must not read stale notes')
    },
  }
  await assert.rejects(readWorkspaceNotebook(reader, 'old-session', [], controller.signal), {
    name: 'AbortError',
  })
})

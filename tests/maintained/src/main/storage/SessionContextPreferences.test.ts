import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { SessionMemoryCaptureStore } from '../../../../../src/mods/memory/main/storage/SessionMemoryCaptureStore'
import { ChatTurnContextFanIn } from '../../../../../src/main/chat/turncontext/FanIn'
import { freezeTurnContextForSend } from '../../../../../src/renderer/src/utils/chat/turnContextFreeze'

async function fixture(run: (path: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'velar-context-prefs-'))
  try {
    await run(join(dir, 'preferences.json'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

describe('task context preferences', () => {
  test('migrates capture-only settings and restores independent source and recall choices', async () =>
    fixture(async (path) => {
      await writeFile(path, JSON.stringify({ old: false, following: true }))
      const store = new SessionMemoryCaptureStore(path)
      assert.equal(store.isCaptureAllowed('old'), false)
      assert.equal(store.isRecallAllowed('old'), true)
      store.writePreference('old', 'recall', false)
      store.setSourcePaused('old', 'workspace.filesystem-touches', true)
      store.write('old', null)
      const restored = new SessionMemoryCaptureStore(path)
      assert.equal(restored.read('old'), null)
      assert.equal(restored.isRecallAllowed('old'), false)
      assert.deepEqual(restored.readPreferences('old').pausedSourceIds, [
        'workspace.filesystem-touches',
      ])
      assert.equal(JSON.parse(await readFile(path, 'utf8')).version, 2)
      restored.setSourcePaused('old', 'memory.recall', false)
      assert.equal(restored.isRecallAllowed('old'), true)
    }))

  test('ignoring a delta consumes only it; task pause also gates mid-run and survives restart', async () =>
    fixture(async (path) => {
      const store = new SessionMemoryCaptureStore(path)
      let seq = 1
      const sourceId = 'workspace.filesystem-touches'
      const source = {
        id: sourceId,
        scopes: ['project'],
        peekCached: ({ afterSeq }: { afterSeq: number }) => ({
          generation: 'g',
          headSeq: 1,
          tailSeq: seq,
          anchors: [],
          deltas: Array.from({ length: seq }, (_, i) => ({
            id: `${sourceId}#${i + 1}`,
            sourceId,
            seq: i + 1,
            occurredAt: i,
            label: `File ${i + 1}`,
            summaryText: `File ${i + 1} changed`,
          })).filter((item) => item.seq > afterSeq),
        }),
      }
      const fanIn = new ChatTurnContextFanIn(undefined, store)
      fanIn.register(source)
      const snapshot = fanIn.peek('session', 'project')
      const frozen = freezeTurnContextForSend({
        snapshot,
        dismissedDeltaIds: [`${sourceId}#1`],
        space: 'project',
        contextViewId: null,
        history: [],
        messageId: 'user-1',
      })!
      assert.deepEqual(frozen.turnContext.receipt.includedDeltaIds, [])
      fanIn.acceptTurn('session', frozen.turnContext.receipt)
      seq = 2
      assert.deepEqual(
        fanIn.peek('session', 'project').deltas.map((item) => item.seq),
        [2]
      )
      fanIn.setSourcePaused('session', 'project', sourceId, true)
      seq = 3
      assert.deepEqual(fanIn.peek('session', 'project', { includeModelOnly: true }).deltas, [])
      const restored = new ChatTurnContextFanIn(undefined, new SessionMemoryCaptureStore(path))
      restored.register(source)
      assert.deepEqual(restored.peek('session', 'project', { includeModelOnly: true }).deltas, [])
      restored.setSourcePaused('session', 'project', sourceId, false)
      assert.deepEqual(restored.peek('session', 'project').deltas, [])
      seq = 4
      assert.deepEqual(
        restored.peek('session', 'project').deltas.map((item) => item.seq),
        [4]
      )
    }))

  test('reports only adopted labels from model-only sources, never their full text', async () =>
    fixture(async (path) => {
      const fanIn = new ChatTurnContextFanIn(undefined, new SessionMemoryCaptureStore(path))
      const delta = {
        id: 'memory.recall#1',
        sourceId: 'memory.recall',
        seq: 1,
        occurredAt: 1,
        label: 'Memory: preferred format',
        summaryText: 'PRIVATE COMPLETE MEMORY BODY',
      }
      fanIn.register({
        id: 'memory.recall',
        scopes: ['project'],
        rendererVisible: false,
        peekCached: ({ afterSeq }) => ({
          generation: 'g',
          headSeq: 1,
          tailSeq: 1,
          anchors: [],
          deltas: afterSeq === 0 ? [delta] : [],
        }),
      })
      assert.deepEqual(fanIn.peek('session', 'project').deltas, [])
      const selected = fanIn.peek('session', 'project', { includeModelOnly: true })
      fanIn.commit('session', selected.observedThrough, selected.deltas)
      const visible = fanIn.peek('session', 'project')
      assert.deepEqual(visible.usedSources, [{ sourceId: 'memory.recall', label: delta.label }])
      assert.ok(!JSON.stringify(visible).includes(delta.summaryText))
      fanIn.acceptTurn('session')
      assert.deepEqual(fanIn.peek('session', 'project').usedSources, [])
    }))
})

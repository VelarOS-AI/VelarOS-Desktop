import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ConversationRunFileChange } from '@shared/conversation/ConversationRunChanges'
import { createConversationRunChanges } from '@main/application/runtime/ConversationRunChanges'
import type {
  ProjectRunCheckpoint,
  ProjectRunCheckpointsApi,
  ProjectRunDiff,
} from '@main/infrastructure/storage/ProjectRunCheckpoints'

const Timing = { captureWaitMs: 50, collectTimeoutMs: 200 }

const file: ConversationRunFileChange = {
  path: 'src/a.ts',
  status: 'modified',
  additions: 1,
  deletions: 1,
  binary: false,
  patch: '@@ -1 +1 @@\n-a\n+b\n',
  patchOmitted: false,
}

function checkpoint(id: string): ProjectRunCheckpoint {
  return {
    sessionId: 's',
    root: '/real/project',
    ref: `refs/velaros/run-changes/s/${id}`,
    commitId: id,
  }
}

/** 假检查点：拍、比按给定的承诺走，记下放掉了哪些。 */
function fakeCheckpoints(options: {
  capture?: () => Promise<Nullable<ProjectRunCheckpoint>>
  diff?: (signal?: AbortSignal) => Promise<ProjectRunDiff>
}) {
  const released: string[] = []
  const api: ProjectRunCheckpointsApi = {
    capture: options.capture ?? (async () => checkpoint('c1')),
    diff: async (_checkpoint, signal) =>
      options.diff ? options.diff(signal) : { files: [file], omittedFiles: 0 },
    release: async (released_) => {
      released.push(released_.commitId)
    },
  }
  return { api, released }
}

void test('a run in a project gets its changes under the registered root, and the checkpoint is released', async () => {
  const { api, released } = fakeCheckpoints({})
  const track = createConversationRunChanges(api, Timing).begin('s', '/real/project', '/project')
  await track.ready(new AbortController().signal)
  const projection = await track.finish('run-1', true)
  assert.ok(projection)
  assert.equal(projection.runId, 'run-1')
  assert.equal(projection.root, '/project')
  assert.deepEqual(projection.files, [file])
  assert.equal(projection.omittedFiles, 0)
  assert.equal(projection.error, null)
  assert.equal(typeof projection.capturedAt, 'number')
  assert.deepEqual(released, ['c1'])
})

void test('no card when nothing changed, when the run is not collected, or when there is no run message', async () => {
  const cases: Array<[ProjectRunDiff, Nullable<string>, boolean]> = [
    [{ files: [], omittedFiles: 0 }, 'run-1', true],
    [{ files: [file], omittedFiles: 0 }, 'run-1', false],
    [{ files: [file], omittedFiles: 0 }, null, true],
  ]
  for (const [diff, runId, collect] of cases) {
    const { api, released } = fakeCheckpoints({ diff: async () => diff })
    const track = createConversationRunChanges(api, Timing).begin('s', '/real', '/project')
    await track.ready(new AbortController().signal)
    assert.equal(await track.finish(runId, collect), null)
    assert.deepEqual(released, ['c1'], 'the checkpoint is released either way')
  }
})

void test('a failed comparison still tells the card that the changes could not be read', async () => {
  const { api, released } = fakeCheckpoints({
    diff: async () => {
      throw new Error('git diff failed: index.lock exists')
    },
  })
  const track = createConversationRunChanges(api, Timing).begin('s', '/real', '/project')
  await track.ready(new AbortController().signal)
  const projection = await track.finish('run-1', true)
  assert.deepEqual(projection?.files, [])
  assert.match(projection?.error ?? '', /index\.lock/)
  assert.deepEqual(released, ['c1'])
})

void test('a comparison that runs past its budget is aborted and reported', async () => {
  let aborted = false
  const { api } = fakeCheckpoints({
    diff: (signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          aborted = true
          reject(signal.reason)
        })
      }),
  })
  const track = createConversationRunChanges(api, Timing).begin('s', '/real', '/project')
  await track.ready(new AbortController().signal)
  const projection = await track.finish('run-1', true)
  assert.equal(aborted, true)
  assert.ok(projection?.error)
})

void test('a checkpoint that takes too long is not used; it is released once it lands', async () => {
  let land!: (value: ProjectRunCheckpoint) => void
  const { api, released } = fakeCheckpoints({
    capture: () => new Promise((resolve) => (land = resolve)),
  })
  const track = createConversationRunChanges(api, Timing).begin('s', '/real', '/project')
  await track.ready(new AbortController().signal)
  assert.equal(await track.finish('run-1', true), null)
  assert.deepEqual(released, [])
  land(checkpoint('late'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(released, ['late'])
})

void test('stopping the run stops the wait; a capture that fails or finds no repository is not a card', async () => {
  const controller = new AbortController()
  const { api } = fakeCheckpoints({ capture: () => new Promise(() => {}) })
  const waiting = createConversationRunChanges(api, { ...Timing, captureWaitMs: 60_000 }).begin(
    's',
    '/real',
    '/project'
  )
  const ready = waiting.ready(controller.signal)
  controller.abort()
  await ready

  for (const capture of [
    async () => null,
    async () => {
      throw new Error('not a git repository')
    },
  ]) {
    const { api: failing, released } = fakeCheckpoints({ capture })
    const track = createConversationRunChanges(failing, Timing).begin('s', '/real', '/project')
    await track.ready(new AbortController().signal)
    assert.equal(await track.finish('run-1', true), null)
    assert.deepEqual(released, [])
  }
})

void test('a timed-out baseline is discarded even if it lands before the run finishes', async () => {
  let land!: (value: ProjectRunCheckpoint) => void
  let compared = false
  const { api, released } = fakeCheckpoints({
    capture: () => new Promise((resolve) => (land = resolve)),
    diff: async () => {
      compared = true
      return { files: [file], omittedFiles: 0 }
    },
  })
  const track = createConversationRunChanges(api, Timing).begin('s', '/real', '/project')
  await track.ready(new AbortController().signal)
  land(checkpoint('late-before-finish'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(await track.finish('run-1', true), null)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(compared, false, 'a late snapshot must not become the baseline after editing starts')
  assert.deepEqual(released, ['late-before-finish'])
})

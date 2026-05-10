import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { WorkspaceMutationCoordinator } from '../../../main/domain/workspace'

test('WorkspaceMutationCoordinator queues concurrent writes touching the same file', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-mutation-coordinator-'))
  try {
    const filePath = join(rootPath, 'shared.ts')
    await writeFile(filePath, 'export const value = 1\n')
    const coordinator = new WorkspaceMutationCoordinator()
    const started: string[] = []
    let releaseFirst!: () => void

    const first = coordinator.runWithMutation({
      paths: [filePath],
      sessionId: 'session-a',
      action: async () => {
        started.push('first')
        await new Promise<void>((resolve) => {
          releaseFirst = resolve
        })
        await writeFile(filePath, 'export const value = 2\n')
        return 'first-done'
      },
    })

    await delay(5)

    const second = coordinator.runWithMutation({
      paths: [filePath],
      sessionId: 'session-b',
      action: async () => {
        started.push('second')
        await writeFile(filePath, 'export const value = 3\n')
        return 'second-done'
      },
    })

    await delay(5)
    assert.deepEqual(started, ['first'])

    releaseFirst()
    const [firstResult, secondResult] = await Promise.all([first, second])

    assert.equal(firstResult.result, 'first-done')
    assert.equal(secondResult.result, 'second-done')
    assert.deepEqual(started, ['first', 'second'])
    assert.equal(secondResult.coordination.queued, true)
    assert.deepEqual(secondResult.coordination.waitedForSessions, ['session-a'])
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

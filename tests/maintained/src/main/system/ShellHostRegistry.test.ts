import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import type { SystemBackgroundTasksChangedEvent } from '@velaros/ipc'
import { readUserFacingErrorMessage } from '@shared/errors/UserFacingError'

import {
  createShellHostRegistry,
  type ShellHostRegistryApi,
} from '@main/platform/application/services/ShellHostRegistry'

let root: string

before(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'velaros-shell-hosts-')))
})

after(async () => {
  await rm(root, { recursive: true, force: true })
})

/** 每个用例一张新表，用完释放，不留后台进程。 */
async function withRegistry(
  run: (shells: ShellHostRegistryApi, events: SystemBackgroundTasksChangedEvent[]) => Promise<void>
): Promise<void> {
  const shells = createShellHostRegistry()
  const events: SystemBackgroundTasksChangedEvent[] = []
  shells.addBackgroundTasksListener((event) => events.push(event))
  try {
    await run(shells, events)
  } finally {
    await shells.dispose()
  }
}

async function startInBackground(
  shells: ShellHostRegistryApi,
  sessionId: string,
  command = 'sleep 30',
  mode: 'workspace-write' | 'danger-full-access' = 'danger-full-access'
): Promise<string> {
  const result = await shells
    .host(root, mode)
    .runCommand(command, { cwd: root, background: true, sessionId })
  const taskId = result.backgroundProcess?.taskId
  assert.ok(taskId, 'background command should register a task')
  return taskId
}

async function waitFor(condition: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met in time')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

function userMessageKey(error: unknown): string | undefined {
  return readUserFacingErrorMessage(error)?.key
}

describe('shared shell hosts', () => {
  test('a background task keeps running and shows up for its session only', async () => {
    await withRegistry(async (shells, events) => {
      const taskId = await startInBackground(shells, 'session-a')

      const own = await shells.listBackgroundTasks({ sessionId: 'session-a', onlyRunning: true })
      assert.deepEqual(
        own.map((task) => [task.id, task.status]),
        [[taskId, 'running']]
      )
      assert.deepEqual(await shells.listBackgroundTasks({ sessionId: 'session-b' }), [])
      assert.deepEqual(
        events.map((event) => [event.changeKind, event.sessionId, event.taskIds]),
        [['recorded', 'session-a', [taskId]]]
      )
    })
  })

  test('the same root under another confinement mode is a separate host but one task list', async () => {
    await withRegistry(async (shells) => {
      const open = await startInBackground(shells, 'session-a')
      const confined = await startInBackground(
        shells,
        'session-a',
        'sleep 30',
        process.platform === 'darwin' ? 'workspace-write' : 'danger-full-access'
      )

      const listed = await shells.listBackgroundTasks({ sessionIds: ['session-a'] })
      assert.deepEqual(new Set(listed.map((task) => task.id)), new Set([open, confined]))
      assert.deepEqual(
        (await shells.listBackgroundTasks({ sessionIds: ['session-a'], limit: 1 })).length,
        1
      )
    })
  })

  test('stopping a task from another session is refused with a readable reason', async () => {
    await withRegistry(async (shells) => {
      const taskId = await startInBackground(shells, 'session-a')

      await assert.rejects(
        shells.terminateBackgroundTask({ taskId, sessionId: 'session-b', force: true }),
        (error: unknown) => userMessageKey(error) === 'errors.backgroundTasks.otherSession'
      )
      await assert.rejects(
        shells.terminateBackgroundTask({ taskId: 'missing', sessionId: 'session-a', force: true }),
        (error: unknown) => userMessageKey(error) === 'errors.backgroundTasks.notFound'
      )
      assert.equal((await shells.listBackgroundTasks({ taskId, onlyRunning: true })).length, 1)
    })
  })

  test('stopping a task reports it and tells listeners', async () => {
    await withRegistry(async (shells, events) => {
      const taskId = await startInBackground(shells, 'session-a')

      const report = await shells.terminateBackgroundTask({
        taskId,
        sessionId: 'session-a',
        force: false,
      })

      assert.equal(report.terminated, true)
      assert.equal(report.statusBefore, 'running')
      assert.equal(report.statusAfter, 'exited')
      assert.deepEqual(events.at(-1)?.changeKind, 'terminated')
      assert.deepEqual(await shells.listBackgroundTasks({ onlyRunning: true }), [])
    })
  })

  test('stopping a session stops every running task in it and leaves the others', async () => {
    await withRegistry(async (shells) => {
      await startInBackground(shells, 'session-a')
      await startInBackground(shells, 'session-a')
      const other = await startInBackground(shells, 'session-b')

      const result = await shells.terminateSessionBackgroundTasks('session-a', true)

      assert.equal(result.requestedCount, 2)
      assert.equal(result.terminatedCount, 2)
      assert.deepEqual(
        (await shells.listBackgroundTasks({ onlyRunning: true })).map((task) => task.id),
        [other]
      )
    })
  })

  test('a task that exits on its own is announced once', async () => {
    await withRegistry(async (shells, events) => {
      const taskId = await startInBackground(shells, 'session-a', 'sleep 0.2')

      await waitFor(() => events.some((event) => event.changeKind === 'exited'))

      assert.deepEqual(
        events.map((event) => [event.changeKind, event.taskIds]),
        [
          ['recorded', [taskId]],
          ['exited', [taskId]],
        ]
      )
      const [task] = await shells.listBackgroundTasks({ taskId })
      assert.equal(task?.status, 'exited')
      assert.equal(task?.exitCode, 0)
    })
  })

  test('stopping everything keeps the hosts usable', async () => {
    await withRegistry(async (shells, events) => {
      await startInBackground(shells, 'session-a')
      await startInBackground(shells, 'session-b')

      await shells.terminateAll()

      assert.deepEqual(await shells.listBackgroundTasks({ onlyRunning: true }), [])
      assert.deepEqual(
        events
          .filter((event) => event.changeKind === 'terminated')
          .map((event) => event.sessionId)
          .sort(),
        ['session-a', 'session-b']
      )
      const result = await shells.host(root, 'danger-full-access').runCommand('printf ok', {
        cwd: root,
      })
      assert.equal(result.stdout, 'ok')
    })
  })

  test('after dispose no host is lent and nothing keeps running', async () => {
    const shells = createShellHostRegistry()
    const host = shells.host(root, 'danger-full-access')
    await startInBackground(shells, 'session-a')

    await shells.dispose()

    assert.deepEqual(await shells.listBackgroundTasks({ onlyRunning: true }), [])
    assert.throws(() => shells.host(root, 'danger-full-access'), /不再执行命令/)
    await assert.rejects(host.runCommand('printf late', { cwd: root }), /不再执行命令/)
  })
})

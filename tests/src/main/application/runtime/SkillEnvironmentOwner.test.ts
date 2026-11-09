import type { SystemBackgroundTasksChangedEvent } from '@velaros/ipc'
import { expect, test } from 'bun:test'

import type { SkillRegistryApi } from '@velaros-ai/capabilities/skills'
import type { ShellBackgroundTaskRecord } from '@velaros-ai/velaros/execution/contracts'

import { SkillEnvironmentOwner } from '../../../../../src/main/application/runtime/SkillEnvironmentOwner'

/** 完整后台任务数据；测试只改变退出事实。 */
function task(status: ShellBackgroundTaskRecord['status']): ShellBackgroundTaskRecord {
  return {
    id: 'task',
    runId: 'run',
    sessionId: 'session',
    command: 'node server.mjs',
    cwd: '/workspace',
    pid: 123,
    logPath: null,
    ports: [],
    reason: null,
    terminateCommand: null,
    forceTerminateCommand: null,
    fallbackTerminateCommand: null,
    requested: true,
    autoStarted: false,
    startedAt: 1,
    updatedAt: 1,
    status,
    recentOutput: null,
  }
}

test('closing a session keeps Skill files until its background task has definitely exited', async () => {
  let listener: LooseOptional<(event: SystemBackgroundTasksChangedEvent) => void>
  let records = [task('running')]
  const calls: string[] = []
  const registry: Pick<SkillRegistryApi, 'collect'> = {
    collect: async () => {
      calls.push('collect')
      return []
    },
  }
  const owner = new SkillEnvironmentOwner(
    {
      environment: { id: 'environment', packages: [], skills: [] },
      skills: [],
      release: async () => {
        calls.push('release')
      },
    },
    registry,
    {
      listBackgroundTasks: async () => records,
      addBackgroundTasksListener: (callback) => {
        listener = callback
        return () => {
          listener = undefined
        }
      },
    },
    'session'
  )
  await owner.release()
  expect(calls).toEqual([])
  records = [task('unknown')]
  await owner.release()
  expect(calls).toEqual([])
  records = [{ ...task('exited'), cleanupIncomplete: true }]
  await owner.release()
  expect(calls).toEqual([])
  records = [task('exited')]
  listener!({
    kind: 'velaros.systemBackgroundTasksChanged',
    changeKind: 'exited',
    sessionId: 'session',
    taskIds: ['task'],
    changedAt: 2,
  })
  await owner.release()
  expect(calls).toEqual(['release', 'collect'])
  expect(listener).toBeUndefined()
  await owner.release()
  expect(calls).toEqual(['release', 'collect'])
})

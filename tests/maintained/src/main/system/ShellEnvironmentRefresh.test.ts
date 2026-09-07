import assert from 'node:assert/strict'
import { test } from 'node:test'

import { shellEnvService } from '@main/storage/core/ShellEnv'

test('a stale environment refresh cannot replace a newer snapshot or emit its revision', async () => {
  const original = Reflect.get(shellEnvService, 'loadShellEnv')
  let resolveOld!: (value: NodeJS.ProcessEnv) => void
  let resolveNew!: (value: NodeJS.ProcessEnv) => void
  let loads = 0
  const notifications: number[] = []
  Reflect.set(
    shellEnvService,
    'loadShellEnv',
    () =>
      new Promise<NodeJS.ProcessEnv>((resolve) => {
        if (loads++ === 0) resolveOld = resolve
        else resolveNew = resolve
      })
  )
  const unsubscribe = shellEnvService.subscribe(() =>
    notifications.push(shellEnvService.getRevision())
  )
  try {
    const oldRefresh = shellEnvService.refreshShellEnv()
    const newRefresh = shellEnvService.refreshShellEnv()
    resolveNew({ PATH: '/new-toolchain' })
    await newRefresh
    resolveOld({ PATH: '/old-toolchain' })
    await oldRefresh
    assert.equal((await shellEnvService.getShellEnv()).PATH, '/new-toolchain')
    assert.deepEqual(notifications, [shellEnvService.getRevision()])
  } finally {
    unsubscribe()
    Reflect.set(shellEnvService, 'loadShellEnv', original)
    Reflect.set(shellEnvService, 'cachedEnv', null)
    Reflect.set(shellEnvService, 'resolvedShell', null)
  }
})

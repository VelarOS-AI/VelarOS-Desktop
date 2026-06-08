/**
 * @test-meta
 * title: 后台任务受控终止契约
 * summary: Shared · 契约：后台任务记录必须携带 sessionId/taskId，并提供受控终止 IPC 所需的请求与结果类型。
 * area: shared
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const Root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function read(path: string): string {
  return readFileSync(resolve(Root, path), 'utf8')
}

test('core background task types expose session ownership and termination results', () => {
  const source = read('packages/core/src/types/system.ts')

  assert.match(source, /sessionId:\s*Nullable<string>/u)
  assert.match(source, /taskId:\s*string/u)
  assert.match(source, /interface SystemBackgroundTaskTerminateRequest/u)
  assert.match(source, /sessionIds\?:\s*string\[\]/u)
  assert.match(source, /interface SystemBackgroundTaskTerminateResult/u)
  assert.match(source, /interface SystemSessionBackgroundTasksTerminateRequest/u)
  assert.match(source, /interface SystemSessionBackgroundTasksTerminateResult/u)
})

test('ipc contract exposes controlled background task termination channels', () => {
  const channels = read('packages/ipc/src/channels.ts')
  const contracts = read('packages/ipc/src/contracts.ts')
  const rendererIpc = read('src/renderer/src/ipc/index.ts')

  assert.match(channels, /System_ListBackgroundTasks/u)
  assert.match(channels, /System_BackgroundTasksChanged/u)
  assert.match(channels, /System_TerminateBackgroundTask/u)
  assert.match(channels, /System_TerminateSessionBackgroundTasks/u)
  assert.match(contracts, /SystemBackgroundTaskTerminateRequest/u)
  assert.match(contracts, /SystemBackgroundTasksChangedEvent/u)
  assert.match(contracts, /SystemSessionBackgroundTasksTerminateResult/u)
  assert.match(rendererIpc, /listBackgroundTasks:\s*\(\s*sessionIdOrSessionIds/u)
  assert.match(rendererIpc, /sessionIds:\s*sessionIdOrSessionIds/u)
  assert.match(rendererIpc, /onBackgroundTasksChanged/u)
  assert.match(rendererIpc, /terminateBackgroundTask/u)
  assert.match(rendererIpc, /terminateSessionBackgroundTasks/u)
})

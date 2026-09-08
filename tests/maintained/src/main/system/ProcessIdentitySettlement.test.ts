import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'

import { manageSystemProcess } from '@velaros-ai/system/execution'

import { processIdentityStore } from '../../../../../src/mods/system/main/storage/process/ProcessIdentity'

test('Desktop process termination keeps waiting until inherited output is drained', async () => {
  const child = Object.assign(new EventEmitter(), {
    pid: 9_876_541,
    unref: () => undefined,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  }) as unknown as ChildProcess
  const owned = manageSystemProcess(child, { platform: 'win32', drainTimeoutMs: 1_000 })
  child.emit('exit', 0, null)
  let settled = false
  const termination = processIdentityStore
    .terminate(child.pid!, 'SIGTERM', owned.identity)
    .then(() => {
      settled = true
    })
  try {
    await Promise.resolve()
    assert.equal(settled, false)
  } finally {
    child.emit('close', 0, null)
    await termination
  }
  assert.equal(settled, true)
})

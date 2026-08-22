import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { buildExternalModProcessTreeTerminationPlan } from '../../../../../src/main/kernel/ExternalModCommandRuntime'

describe('external Mod command process-tree termination', () => {
  it('Windows 使用 taskkill /T，并在 SIGKILL 升级时追加 /F', () => {
    assert.deepEqual(buildExternalModProcessTreeTerminationPlan(123, 'SIGTERM', 'win32'), {
      kind: 'command',
      file: 'taskkill',
      args: ['/PID', '123', '/T'],
    })
    assert.deepEqual(buildExternalModProcessTreeTerminationPlan(123, 'SIGKILL', 'win32'), {
      kind: 'command',
      file: 'taskkill',
      args: ['/PID', '123', '/T', '/F'],
    })
  })

  it('POSIX 优先终止 detached 进程组，并保留单 pid 回退', () => {
    assert.deepEqual(buildExternalModProcessTreeTerminationPlan(123, 'SIGTERM', 'darwin'), {
      kind: 'signal',
      pid: -123,
      fallbackPid: 123,
      signal: 'SIGTERM',
    })
  })
})

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  buildCliProcessTreeTerminationPlan,
  resolveCliShellCommandSpec,
  shouldDetachCliProcess,
} from '@main/ports/cli/CliProcessLifecycle'

describe('CLI process lifecycle platform strategy', () => {
  test('runs install commands through the native shell contract', () => {
    assert.deepEqual(
      resolveCliShellCommandSpec(
        'winget install --id GitHub.cli',
        { ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
        'win32'
      ),
      {
        file: 'C:\\Windows\\System32\\cmd.exe',
        args: ['/d', '/s', '/c', 'winget install --id GitHub.cli'],
      }
    )
    assert.deepEqual(
      resolveCliShellCommandSpec('brew install gh', { SHELL: '/bin/zsh' }, 'darwin'),
      {
        file: '/bin/zsh',
        args: ['-lc', 'brew install gh'],
      }
    )
  })

  test('terminates complete CLI process trees on every supported desktop platform', () => {
    assert.equal(shouldDetachCliProcess('win32'), false)
    assert.equal(shouldDetachCliProcess('linux'), true)
    assert.deepEqual(buildCliProcessTreeTerminationPlan(42, 'SIGTERM', 'win32'), {
      kind: 'command',
      file: 'taskkill',
      args: ['/PID', '42', '/T'],
    })
    assert.deepEqual(buildCliProcessTreeTerminationPlan(42, 'SIGKILL', 'win32'), {
      kind: 'command',
      file: 'taskkill',
      args: ['/PID', '42', '/T', '/F'],
    })
    assert.deepEqual(buildCliProcessTreeTerminationPlan(42, 'SIGTERM', 'linux'), {
      kind: 'signal',
      pid: -42,
      fallbackPid: 42,
      signal: 'SIGTERM',
    })
  })
})

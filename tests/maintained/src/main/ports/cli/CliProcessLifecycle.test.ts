import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { spyOn } from 'bun:test'
import { shellEnvService } from '@main/storage/core/ShellEnv'
import { runCliCommand } from '@main/ports/cli/runner'

import {
  buildCliProcessTreeTerminationPlan,
  resolveCliShellCommandSpec,
  shouldDetachCliProcess,
} from '@main/ports/cli/CliProcessLifecycle'

describe('CLI process lifecycle platform strategy', () => {
  test(
    'preserves the selected POSIX shell after readiness succeeds',
    { skip: process.platform === 'win32' },
    async () => {
      const result = await resolveCliShellCommandSpec(
        'printf ready',
        { ...process.env, SHELL: '/bin/sh' },
        process.platform
      )
      assert.equal(result.file, '/bin/sh')
      assert.deepEqual(result.args, ['-lc', 'printf ready'])
      assert.equal(result.env.VELAROS_SHELL_READINESS, 'ready')
    }
  )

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

  test('does not launch when cancellation arrives during environment lookup', async () => {
    const controller = new AbortController()
    const environment = spyOn(shellEnvService, 'getShellEnv').mockImplementation(async () => {
      await Promise.resolve()
      controller.abort(new Error('cancelled during environment lookup'))
      return { ...process.env }
    })
    try {
      await assert.rejects(
        runCliCommand({
          executable: '/fixture/should-never-be-spawned',
          signal: controller.signal,
        }),
        /cancelled during environment lookup/
      )
    } finally {
      environment.mockRestore()
    }
  })

  test('observes a real exit code after stdin EOF and bounds timeout cleanup', async () => {
    const environment = spyOn(shellEnvService, 'getShellEnv').mockResolvedValue({ ...process.env })
    try {
      const completed = await runCliCommand({
        executable: process.execPath,
        args: [
          '-e',
          "process.stdin.resume(); process.stdin.on('end',()=>{process.stdout.write('eof');process.exitCode=7})",
        ],
        timeoutMs: 5_000,
      })
      assert.equal(completed.stdout, 'eof')
      assert.equal(completed.exitCode, 7)
      assert.equal(completed.cleanupIncomplete, false)
      const timedOut = await runCliCommand({
        executable: process.execPath,
        args: ['-e', 'setInterval(()=>{},1000)'],
        timeoutMs: 30,
      })
      assert.equal(timedOut.timedOut, true)
      assert.equal(timedOut.cleanupIncomplete, false)
      assert.ok(timedOut.durationMs < 6_000)
    } finally {
      environment.mockRestore()
    }
  })
})

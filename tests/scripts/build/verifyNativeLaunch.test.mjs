// 用途：验证 Windows/Linux 发布启动探针的进程结果、隔离数据目录和失败清理。
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { test } from 'node:test'

import {
  nativeLaunchExecutable,
  verifyNativeLaunch,
} from '../../../scripts/build/verifyNativeLaunch.mjs'

test('selects the native executable and rejects unsupported hosts', () => {
  assert.match(nativeLaunchExecutable('win32'), /win-unpacked[/\\]VelarOS Desktop\.exe$/u)
  assert.match(nativeLaunchExecutable('linux'), /linux-unpacked[/\\]velaros-desktop$/u)
  assert.throws(() => nativeLaunchExecutable('darwin'), /Windows or Linux/u)
})

test('requires the rendered application marker and cleans isolated data even after a failed launch', async () => {
  for (const result of [
    { status: 0, signal: null, stdout: 'VELAROS_MAC_LAUNCH_SMOKE_OK' },
    { status: 0, signal: null, stdout: '' },
    { status: 1, signal: null, stdout: 'VELAROS_MAC_LAUNCH_SMOKE_OK' },
    { error: new Error('launch timed out') },
  ]) {
    let smokeRoot
    const running = verifyNativeLaunch({
      platform: 'win32',
      launch: (_executable, args, options) => {
        smokeRoot = dirname(options.env.VELAROS_DATA_ROOT)
        assert.ok(existsSync(smokeRoot))
        assert.equal(dirname(options.env.VELAROS_SHARED_DATA_ROOT), smokeRoot)
        assert.equal(options.env.VELAR_HOOKS_PORT, '0')
        assert.deepEqual(args, ['--velaros-mac-launch-smoke-test'])
        return result
      },
    })
    if (result.status === 0 && result.stdout) await running
    else await assert.rejects(running)
    assert.equal(existsSync(smokeRoot), false)
  }
})

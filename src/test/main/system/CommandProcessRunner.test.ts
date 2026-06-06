/**
 * @test-meta
 * title: 命令进程执行核心
 * summary: Main · System：workspace/system 命令执行器共享同一个进程启动、缓冲、日志与超时核心。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { CommandProcessRunner } from '../../../main/system/storage/commands/ProcessRunner'
import { CommandHelper } from '../../../main/workspace/storage/commands/Helpers'

test('CommandProcessRunner captures foreground stdout and stderr through the shared core', async () => {
  const runner = new CommandProcessRunner(new CommandHelper())
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-process-runner-'))

  try {
    const result = await runner.runForeground({
      command: 'printf out && printf err >&2',
      cwd: rootDir,
      shellPath: '/bin/sh',
      env: process.env,
      timeoutMs: 5_000,
      outputLogPrefix: 'foreground',
      timerName: 'test.foreground',
    })

    assert.equal(result.success, true)
    assert.equal(result.stdout, 'out')
    assert.equal(result.stderr, 'err')
    assert.equal(result.timedOut, false)
    assert.equal(result.truncated, false)
    assert.equal(result.logPath, null)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('CommandProcessRunner keeps a full output log only when foreground output is truncated', async () => {
  const runner = new CommandProcessRunner(new CommandHelper())
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-process-runner-'))

  try {
    const result = await runner.runForeground({
      command: "printf '1234567890'",
      cwd: rootDir,
      shellPath: '/bin/sh',
      env: process.env,
      timeoutMs: 5_000,
      maxOutputChars: 4,
      outputLogPrefix: 'foreground',
      outputLogDir: rootDir,
      timerName: 'test.foreground.truncated',
    })

    assert.equal(result.success, true)
    assert.equal(result.stdout, '7890')
    assert.equal(result.truncated, true)
    assert.equal(typeof result.logPath, 'string')
    assert.equal(existsSync(result.logPath ?? ''), true)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

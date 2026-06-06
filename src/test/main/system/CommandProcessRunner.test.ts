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

test('CommandProcessRunner terminates foreground command when abort signal fires', async () => {
  const runner = new CommandProcessRunner(new CommandHelper())
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-process-runner-'))
  const abortController = new AbortController()
  const startedAt = Date.now()

  try {
    const run = runner.runForeground({
      command: 'sleep 10',
      cwd: rootDir,
      shellPath: '/bin/sh',
      env: process.env,
      timeoutMs: 60_000,
      outputLogPrefix: 'foreground',
      timerName: 'test.foreground.abort',
      abortSignal: abortController.signal,
    })

    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50))
    abortController.abort('test-abort')

    const result = await Promise.race([
      run,
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('foreground command did not abort')), 2_000)
      }),
    ])

    assert.equal(result.success, false)
    assert.equal(result.timedOut, false)
    assert.equal(result.aborted, true)
    assert.notEqual(result.signal, null)
    assert.ok(Date.now() - startedAt < 2_000)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('CommandProcessRunner launches background commands in an addressable process group', async () => {
  if (process.platform === 'win32') return

  const runner = new CommandProcessRunner(new CommandHelper())
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-process-runner-bg-'))
  const logPath = join(rootDir, 'background.log')
  let pid: Nullable<number> = null

  try {
    const result = await runner.launchBackground({
      command: 'sleep 60',
      cwd: rootDir,
      shellPath: '/bin/sh',
      env: process.env,
      maxOutputChars: 1000,
      logPath,
      unsupportedMessage: 'background unsupported',
    })
    pid = result.pid

    assert.equal(result.success, true)
    assert.ok(pid && pid > 0)
    assert.doesNotThrow(() => process.kill(-pid!, 0))
  } finally {
    if (pid) {
      try {
        process.kill(-pid, 'SIGKILL')
      } catch {
        try {
          process.kill(pid, 'SIGKILL')
        } catch {
          // Process may have exited between launch and cleanup.
        }
      }
    }
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('CommandVerification marks aborted command output separately from failures', async () => {
  const { CommandVerification } = await import('../../../main/workspace/storage/commands/Verification')
  const verification = new CommandVerification()

  const summary = verification.summarize(
    'bun run test',
    '',
    'terminated by abort signal',
    false,
    false,
    false,
    true
  )

  assert.equal(summary.status, 'aborted')
  assert.deepEqual(summary.issues, ['command aborted before completion'])
})

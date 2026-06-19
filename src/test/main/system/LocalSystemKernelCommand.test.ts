/**
 * @test-meta
 * title: 本地系统内核命令执行
 * summary: Main · System：验证本地系统内核命令取消时终止整组子进程。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { createLocalSystemKernel } from '@velaros/system-tools'

function quoteShellArg(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitForProcessExit(pid: number, timeoutMs = 1_500): Promise<boolean> {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (!isProcessAlive(pid)) return true
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 25))
  }
  return !isProcessAlive(pid)
}

test('LocalSystemKernel abort terminates foreground child process groups', async () => {
  if (process.platform === 'win32') return

  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-local-kernel-command-'))
  const markerPath = join(rootPath, 'orphan-marker.txt')
  const abortController = new AbortController()
  const kernel = createLocalSystemKernel({ cwd: rootPath })

  try {
    const script = `setTimeout(() => require('fs').writeFileSync(${JSON.stringify(markerPath)}, 'orphan'), 700)`
    const run = kernel.runCommand(
      `${quoteShellArg(process.execPath)} -e ${quoteShellArg(script)} & wait`,
      { cwd: rootPath, timeoutMs: 60_000 },
      false,
      abortController.signal
    )

    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50))
    abortController.abort('test-abort')

    const result = await Promise.race([
      run,
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('local kernel command did not abort')), 2_000)
      }),
    ])
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 1_000))

    assert.equal(result.aborted, true)
    assert.equal(existsSync(markerPath), false)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('LocalSystemKernel reaps plain foreground background stragglers after shell exit', async () => {
  if (process.platform === 'win32') return

  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-local-kernel-reap-'))
  const pidPath = join(rootPath, 'straggler.pid')
  const kernel = createLocalSystemKernel({ cwd: rootPath })
  let pid: Nullable<number> = null

  try {
    const result = await kernel.runCommand(
      `sleep 60 >/dev/null 2>&1 & echo $! > ${quoteShellArg(pidPath)}`,
      { cwd: rootPath, timeoutMs: 5_000 }
    )
    pid = Number((await readFile(pidPath, 'utf8')).trim())

    assert.equal(result.success, true)
    assert.equal(Number.isInteger(pid), true)
    assert.equal(await waitForProcessExit(pid), true)
  } finally {
    if (pid && isProcessAlive(pid)) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // Process may have exited between assertion and cleanup.
      }
    }
    await rm(rootPath, { recursive: true, force: true })
  }
})

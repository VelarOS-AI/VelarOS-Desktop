import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import { resolveStandardNodeExecutable } from '../../../../src/main/infrastructure/StandardNodeRuntime'

const fixture = join(import.meta.dirname, 'fixtures/dataRootLockProcess.mjs')
interface ProbeResult {
  pid: number
  acquired?: boolean
  heldBy?: { unknown?: boolean; pid?: number }
  error?: { code?: string; message: string }
  dialog?: { detail: string }
  second?: { acquired: boolean }
  third?: { acquired: boolean }
  stableOwner?: boolean
  metadataRemoved?: boolean
  lockDatabasePreserved?: boolean
  foreignMetadataPreserved?: boolean
}

function createProbe() {
  const root = mkdtempSync(join(tmpdir(), 'velaros-dataroot-lock-test-'))
  const children: ChildProcess[] = []
  const exits: Array<Promise<void>> = []
  const start = (mode = 'hold', group?: string, driver: 'bun' | 'builtin' | 'native' = 'bun') => {
    const child = spawn(
      driver === 'bun' ? process.execPath : resolveStandardNodeExecutable(),
      [
        driver === 'bun'
          ? fixture
          : join(import.meta.dirname, 'fixtures/dataRootLockNativeProcess.mjs'),
      ],
      {
        env: {
          ...process.env,
          VELAR_LOCK_PROBE_ROOT: root,
          VELAR_LOCK_PROBE_MODE: mode,
          VELAR_LOCK_PROBE_GROUP: group,
          VELAR_LOCK_PROBE_DRIVER: driver,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    )
    children.push(child)
    let output = ''
    child.stderr?.on('data', (chunk) => {
      output += String(chunk)
    })
    child.stdout?.on('data', (chunk) => {
      output += String(chunk)
    })
    const result = async (): Promise<ProbeResult> => {
      const path = join(root, `result-${child.pid}.json`)
      const deadline = Date.now() + 12_000
      while (!existsSync(path)) {
        if (child.exitCode !== null || child.signalCode || Date.now() > deadline)
          throw new Error(`probe failed: ${output}`)
        await TimerScope.sleep(5, { label: 'DataRootLock.test.result' })
      }
      return JSON.parse(readFileSync(path, 'utf8')) as ProbeResult
    }
    const settled = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    exits.push(settled)
    return {
      child,
      result,
      settled,
      release: () => writeFileSync(join(root, `release-${child.pid}`), ''),
    }
  }
  const cleanup = async () => {
    for (const child of children)
      if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    await Promise.all(exits)
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
  }
  return { root, start, cleanup }
}

void test('empty and stale initialization windows have one OS owner, and process death releases it', async () => {
  const probe = createProbe()
  try {
    for (const group of ['empty', 'stale']) {
      const first = probe.start('hold', group)
      const deadline = Date.now() + 10_000
      while (!existsSync(join(probe.root, `read-${group}-${first.child.pid}`))) {
        if (Date.now() > deadline) throw new Error('owner did not reach metadata initialization')
        await TimerScope.sleep(5, { label: 'DataRootLock.test.initialization' })
      }
      const second = probe.start('hold')
      const secondResult = await second.result()
      assert.equal(secondResult.acquired, false)
      assert.deepEqual(secondResult.heldBy, { unknown: true })
      writeFileSync(join(probe.root, `continue-${group}`), '')
      const processes = [first, second]
      const results = await Promise.all(processes.map((process) => process.result()))
      assert.equal(results.filter((result) => result.acquired).length, 1, JSON.stringify(results))
      assert.equal(results.filter((result) => result.acquired === false).length, 1)
      const winner = results.findIndex((result) => result.acquired)
      const loser = 1 - winner
      if (group === 'empty') {
        assert.deepEqual(results[loser]!.heldBy, { unknown: true })
        assert.match(results[loser]!.dialog?.detail ?? '', /initializing or holding/u)
        assert.doesNotMatch(results[loser]!.dialog?.detail ?? '', /Holder PID/u)
      }
      const metadata = join(probe.root, 'run/velaros.lock')
      processes[loser]!.release()
      await processes[loser]!.settled
      assert.equal(JSON.parse(readFileSync(metadata, 'utf8')).pid, results[winner]!.pid)
      processes[winner]!.child.kill('SIGKILL')
      await processes[winner]!.settled
      assert.equal(existsSync(metadata), true)
    }
    const recovered = probe.start('once')
    assert.equal((await recovered.result()).acquired, true)
    await recovered.settled
    assert.equal(existsSync(join(probe.root, 'run/velaros-lock.sqlite')), true)
    assert.equal(existsSync(join(probe.root, 'run/velaros.lock')), false)
  } finally {
    await probe.cleanup()
  }
})

void test('simultaneous nonblocking attempts never admit two writers and allow a later retry', async () => {
  const probe = createProbe()
  try {
    const processes = [probe.start('hold'), probe.start('hold')]
    const results = await Promise.all(processes.map((process) => process.result()))
    assert.ok(
      results.every((result) => result.acquired !== undefined),
      JSON.stringify(results)
    )
    assert.ok(results.filter((result) => result.acquired).length <= 1, JSON.stringify(results))
    for (const process of processes) process.release()
    await Promise.all(processes.map((process) => process.settled))
    const retry = probe.start('once')
    assert.equal((await retry.result()).acquired, true)
    await retry.settled
  } finally {
    await probe.cleanup()
  }
})

void test('builtin Node SQLite and the Desktop native driver share exclusion and exit recovery', async () => {
  const probe = createProbe()
  try {
    mkdirSync(join(probe.root, 'run'))
    const desktop = probe.start('hold', undefined, 'native')
    assert.equal((await desktop.result()).acquired, true)
    const builtinBlocked = probe.start('once', undefined, 'builtin')
    assert.equal((await builtinBlocked.result()).acquired, false)
    await builtinBlocked.settled
    desktop.child.kill('SIGKILL')
    await desktop.settled
    const builtin = probe.start('hold', undefined, 'builtin')
    assert.equal((await builtin.result()).acquired, true)
    const desktopBlocked = probe.start('once', undefined, 'native')
    assert.equal((await desktopBlocked.result()).acquired, false)
    await desktopBlocked.settled
    builtin.child.kill('SIGKILL')
    await builtin.settled
    const recovered = probe.start('once', undefined, 'native')
    assert.equal((await recovered.result()).acquired, true)
    await recovered.settled
  } finally {
    await probe.cleanup()
  }
})

void test('reentry preserves ownership and release never removes a foreign owner record or lock database', async () => {
  const probe = createProbe()
  try {
    const process = probe.start('reentrant')
    const result = await process.result()
    await process.settled
    assert.equal(result.acquired, true)
    assert.deepEqual(result.second, { acquired: true })
    assert.deepEqual(result.third, { acquired: true })
    assert.equal(result.stableOwner, true)
    assert.equal(result.metadataRemoved, true)
    assert.equal(result.lockDatabasePreserved, true)
    const foreign = probe.start('foreign-metadata')
    assert.equal((await foreign.result()).foreignMetadataPreserved, true)
    await foreign.settled
  } finally {
    await probe.cleanup()
  }
})

void test('lock errors fail closed and a failed metadata commit releases its OS lock', async () => {
  const probe = createProbe()
  try {
    const failure = probe.start('write-failure')
    const failed = await failure.result()
    assert.equal(failed.acquired, undefined)
    assert.match(failed.error?.message ?? '', /EISDIR|ENOTDIR|EEXIST|EPERM/u)
    await failure.settled
    const next = probe.start('once')
    assert.equal((await next.result()).acquired, true)
    await next.settled
    writeFileSync(join(probe.root, 'run/velaros-lock.sqlite'), 'not a sqlite database')
    const corrupt = probe.start('once')
    const result = await corrupt.result()
    await corrupt.settled
    assert.equal(result.acquired, undefined)
    assert.ok(result.error)
    assert.equal(existsSync(join(probe.root, 'run/velaros.lock')), false)
  } finally {
    await probe.cleanup()
  }
})

void test('diagnostic metadata cannot block an available OS lock even when its PID is alive', async () => {
  const probe = createProbe()
  try {
    mkdirSync(join(probe.root, 'run'))
    writeFileSync(
      join(probe.root, 'run/velaros.lock'),
      JSON.stringify({
        pid: process.pid,
        version: 'diagnostic',
        startedAt: 'earlier',
        ownerId: 'prior-owner',
      })
    )
    const child = probe.start('once')
    const result = await child.result()
    await child.settled
    assert.equal(result.acquired, true)
    assert.equal(existsSync(join(probe.root, 'run/velaros.lock')), false)
  } finally {
    await probe.cleanup()
  }
})

/**
 * @test-meta
 * title: 桌面控制 sidecar 协议与管理器
 * summary: computer-runtime 的 stdio 协议编解码、请求/响应关联、可用性与生命周期（sidecar 全程 mock）。
 * area: tools
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { test } from 'bun:test'

import {
  ComputerSidecarManager,
  type ComputerSidecarProcess,
  decodeComputerResponse,
  drainResponseLines,
  encodeComputerRequest,
  resolveComputerHelper,
} from '@velaros/computer-runtime'

// ─── Protocol codec ────────────────────────────────────────────────────────

test('encodeComputerRequest produces newline-terminated JSON', () => {
  const line = encodeComputerRequest(7, 'left_click', { x: 100, y: 200 })
  assert.equal(line.endsWith('\n'), true)
  const parsed = JSON.parse(line.trim())
  assert.deepEqual(parsed, { id: 7, command: 'left_click', payload: { x: 100, y: 200 } })
})

test('decodeComputerResponse parses success and failure envelopes', () => {
  const ok = decodeComputerResponse('{"id":1,"ok":true,"result":{"x":5}}')
  assert.equal(ok.ok, true)
  assert.deepEqual((ok as { result: unknown }).result, { x: 5 })

  const fail = decodeComputerResponse('{"id":2,"ok":false,"error":{"code":"boom","message":"nope"}}')
  assert.equal(fail.ok, false)
  assert.deepEqual((fail as { error: unknown }).error, { code: 'boom', message: 'nope' })
})

test('decodeComputerResponse rejects malformed lines', () => {
  assert.throws(() => decodeComputerResponse('not json'))
  assert.throws(() => decodeComputerResponse('{"id":1}'))
  assert.throws(() => decodeComputerResponse(''))
})

test('drainResponseLines splits complete lines and keeps the partial tail', () => {
  const { lines, rest } = drainResponseLines('{"a":1}\n{"b":2}\n{"c":')
  assert.deepEqual(lines, ['{"a":1}', '{"b":2}'])
  assert.equal(rest, '{"c":')
})

// ─── Mocked sidecar process ─────────────────────────────────────────────────

interface FakeProcess extends ComputerSidecarProcess {
  stdoutEmitter: EventEmitter
  written: string[]
  killed: boolean
  emitLine: (obj: unknown) => void
}

function createFakeProcess(): FakeProcess {
  const stdoutEmitter = new EventEmitter()
  const written: string[] = []
  const proc: FakeProcess = {
    stdoutEmitter,
    written,
    killed: false,
    stdin: {
      write: (chunk: string) => {
        written.push(chunk)
      },
      end: () => undefined,
    },
    stdout: {
      on: (event, listener) => {
        if (event === 'data') stdoutEmitter.on('data', listener)
      },
    },
    stderr: { on: () => undefined },
    on: () => undefined,
    kill: () => {
      proc.killed = true
    },
    emitLine: (obj: unknown) => {
      stdoutEmitter.emit('data', `${JSON.stringify(obj)}\n`)
    },
  }
  return proc
}

function helperSpec() {
  return {
    pythonCommand: 'python3',
    helperScript: '/fake/mac_helper.py',
    runtimeDir: '/fake',
    bundledVenv: false,
  }
}

test('manager completes handshake then correlates a request/response', async () => {
  const fake = createFakeProcess()
  const manager = new ComputerSidecarManager({
    resolveHelper: helperSpec,
    spawnProcess: () => fake,
  })

  const startPromise = manager.start()
  fake.emitLine({ id: 0, ok: true, result: { ready: true } })
  await startPromise
  assert.equal(manager.isReady(), true)

  const sizePromise = manager.screenSize()
  // request() awaits start() (already resolved) before writing; let that microtask flush.
  await Promise.resolve()
  const written = JSON.parse(fake.written.at(-1)!.trim())
  assert.equal(written.command, 'screen_size')
  fake.emitLine({ id: written.id, ok: true, result: { width: 1440, height: 900 } })
  const size = await sizePromise
  assert.equal(size.width, 1440)

  manager.dispose()
  assert.equal(fake.killed, true)
})

test('manager rejects a request when the helper returns an error envelope', async () => {
  const fake = createFakeProcess()
  const manager = new ComputerSidecarManager({
    resolveHelper: helperSpec,
    spawnProcess: () => fake,
  })
  const startPromise = manager.start()
  fake.emitLine({ id: 0, ok: true, result: { ready: true } })
  await startPromise

  const clickPromise = manager.leftClick(10, 20)
  await Promise.resolve()
  const written = JSON.parse(fake.written.at(-1)!.trim())
  fake.emitLine({ id: written.id, ok: false, error: { code: 'helper_error', message: 'denied' } })
  await assert.rejects(clickPromise, /helper_error: denied/)
  manager.dispose()
})

test('ensureAvailable reports unavailable when the helper cannot be resolved', async () => {
  const manager = new ComputerSidecarManager({
    resolveHelper: () => null,
  })
  const availability = await manager.ensureAvailable()
  assert.equal(availability.available, false)
  assert.notEqual(availability.reason, 'available')
})

test('resolveComputerHelper selects the Linux helper when it is present', async () => {
  const runtimeDir = await mkdtemp(join(tmpdir(), 'vela-computer-runtime-linux-'))

  try {
    const helperPath = join(runtimeDir, 'linux_helper.py')
    await writeFile(helperPath, '#!/usr/bin/env python3\n')

    const spec = resolveComputerHelper({
      platform: 'linux',
      resourceRoots: [runtimeDir],
    })

    assert.ok(spec)
    assert.equal(spec.helperScript, helperPath)
    assert.equal(spec.runtimeDir, runtimeDir)
    assert.equal(spec.pythonCommand, 'python3')
  } finally {
    await rm(runtimeDir, { recursive: true, force: true })
  }
})

test('Linux computer helper resources avoid macOS-only dependencies', async () => {
  const runtimeDir = resolve(process.cwd(), 'packages', 'computer-runtime', 'runtime')
  const helperPath = join(runtimeDir, 'linux_helper.py')
  const requirementsPath = join(runtimeDir, 'requirements-linux.txt')
  const packageScriptPath = resolve(process.cwd(), 'scripts', 'packageComputerUseResources.mjs')
  const managerSourcePath = resolve(
    process.cwd(),
    'packages',
    'computer-runtime',
    'src',
    'ComputerSidecarManager.ts'
  )

  assert.equal(existsSync(helperPath), true)
  assert.equal(existsSync(requirementsPath), true)

  const requirements = await readFile(requirementsPath, 'utf8')
  assert.match(requirements, /pyautogui/u)
  assert.doesNotMatch(requirements, /pyobjc/u)

  const packageScript = await readFile(packageScriptPath, 'utf8')
  assert.match(packageScript, /requirements-linux\.txt/u)

  const managerSource = await readFile(managerSourcePath, 'utf8')
  assert.doesNotMatch(managerSource, /Linux desktop control is not supported/u)
})

test('ensureAvailable surfaces permission-missing from check', async () => {
  const fake = createFakeProcess()
  const manager = new ComputerSidecarManager({
    resolveHelper: helperSpec,
    spawnProcess: () => fake,
  })
  const availabilityPromise = manager.ensureAvailable()
  // Handshake, then the check response with a denied permission.
  fake.emitLine({ id: 0, ok: true, result: { ready: true } })
  // Give the manager a tick to send the check request.
  await Promise.resolve()
  await Promise.resolve()
  const checkRequest = JSON.parse(fake.written.at(-1)!.trim())
  assert.equal(checkRequest.command, 'check')
  fake.emitLine({
    id: checkRequest.id,
    ok: true,
    result: { platform: 'darwin', accessibility: false, screenRecording: true },
  })
  const availability = await availabilityPromise
  assert.equal(availability.available, false)
  assert.equal(availability.reason, 'permission-missing')
  manager.dispose()
})

test('request times out when the helper never responds', async () => {
  const fake = createFakeProcess()
  const manager = new ComputerSidecarManager({
    resolveHelper: helperSpec,
    spawnProcess: () => fake,
    requestTimeoutMs: 20,
  })
  const startPromise = manager.start()
  fake.emitLine({ id: 0, ok: true, result: { ready: true } })
  await startPromise
  await assert.rejects(manager.typeText('hi'), /timed out/)
  manager.dispose()
})

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'

import { AppError } from '@velaros-ai/core/error'
import type { ShellCommandResult } from '@velaros-ai/velaros/shell'
import { createLocalShellHost } from '@velaros-ai/velaros/shell/local'
import type { WhisperRuntimeSpec } from '../../../../../src/main/platform/domain/types/ResourcesTypes'
import { WhisperTranscriptionService, type WhisperTranscriptionServiceOptions } from '../../../../../src/main/platform/application/services/WhisperTranscriptionService'

const roots: string[] = []
const services: WhisperTranscriptionService[] = []
afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.dispose()))
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})
const wav = Buffer.alloc(60)
wav.write('RIFF', 0)
wav.write('WAVE', 8)
const request = { audioBase64: wav.toString('base64'), locale: 'zh-CN' }
const success: ShellCommandResult = {
  command: 'test',
  cwd: '/test',
  exitCode: 0,
  signal: null,
  stdout: '',
  stderr: '',
  durationMs: 1,
  timedOut: false,
  aborted: false,
  truncated: false,
  success: true,
  verification: { kind: 'unknown', status: 'passed', issues: [] },
}
const deferred = <T = void>() => Promise.withResolvers<T>()

async function fixture(overrides: Partial<WhisperTranscriptionServiceOptions> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'desktop-speech-'))
  roots.push(root)
  const runtime: WhisperRuntimeSpec = {
    packageRoot: root,
    command: process.execPath,
    modelPath: join(root, 'model $(literal) space.bin'),
    version: 'test',
  }
  const service = new WhisperTranscriptionService({
    resolveRuntime: () => runtime,
    createTempDir: () => mkdtemp(join(root, 'recording space-')),
    runCli: async (_runtime, args) => {
      await writeFile(`${args[args.indexOf('--output-file') + 1]}.txt`, '  转录结果  \n')
      return success
    },
    ...overrides,
  })
  services.push(service)
  return { root, runtime, service }
}

test('transcription is serialized through file cleanup and can run again', async () => {
  const { root, service } = await fixture()
  const first = service.transcribe(request)
  await assert.rejects(
    service.transcribe(request),
    (error) => error instanceof AppError && error.code === 'CONFLICT'
  )
  assert.deepEqual(await first, { text: '转录结果' })
  assert.deepEqual(await readdir(root), [])
  assert.deepEqual(await service.transcribe(request), { text: '转录结果' })
  assert.deepEqual(await readdir(root), [])
})

test('invalid recordings and missing resources fail before creating temporary files', async () => {
  let temporaryFiles = 0
  const { service } = await fixture({
    createTempDir: async () => {
      temporaryFiles++
      return '/unused'
    },
  })
  for (const audioBase64 of [
    '',
    Buffer.alloc(60).toString('base64'),
    Buffer.alloc(6 * 1024 * 1024 + 1).toString('base64'),
  ]) {
    await assert.rejects(
      service.transcribe({ ...request, audioBase64 }),
      (error) => error instanceof AppError && error.code === 'VALIDATION'
    )
  }
  const unavailable = await fixture({ resolveRuntime: () => null })
  await assert.rejects(
    unavailable.service.transcribe(request),
    (error) => error instanceof AppError && error.code === 'NOT_FOUND'
  )
  assert.equal(temporaryFiles, 0)
  assert.deepEqual(await readdir(unavailable.root), [])
})

test('logout interruption waits for CLI completion before cleaning audio and permits a later request', async () => {
  const entered = deferred<AbortSignal>()
  const finished = deferred<ShellCommandResult>()
  let input = ''
  let calls = 0
  const { root, service } = await fixture({
    runCli: async (_runtime, args, signal) => {
      calls++
      input = args[args.indexOf('--file') + 1]!
      entered.resolve(signal)
      if (calls === 1) return finished.promise
      await writeFile(`${args[args.indexOf('--output-file') + 1]}.txt`, '下一次')
      return success
    },
  })
  const run = service.transcribe(request)
  const rejected = assert.rejects(run, { name: 'AbortError' })
  const signal = await entered.promise
  let settled = false
  const interruption = service.interrupt().then(() => {
    settled = true
  })
  assert.equal(signal.aborted, true)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(settled, false)
  assert.equal(existsSync(input), true)
  await assert.rejects(
    service.transcribe(request),
    (error) => error instanceof AppError && error.code === 'CONFLICT'
  )
  finished.resolve({ ...success, aborted: true, success: false })
  await interruption
  await rejected
  assert.deepEqual(await readdir(root), [])
  assert.deepEqual(await service.transcribe(request), { text: '下一次' })
})

test('shutdown closes admission synchronously and handles reentrant cancellation with one receipt', async () => {
  const entered = deferred<AbortSignal>()
  const finished = deferred<ShellCommandResult>()
  const { root, service } = await fixture({
    runCli: async (_runtime, _args, signal) => {
      entered.resolve(signal)
      return finished.promise
    },
  })
  const run = assert.rejects(service.transcribe(request), { name: 'AbortError' })
  const signal = await entered.promise
  let reentrant: Promise<void> | undefined
  signal.addEventListener(
    'abort',
    () => {
      reentrant = service.dispose()
    },
    { once: true }
  )
  const closing = service.dispose()
  assert.equal(service.dispose(), closing)
  assert.equal(reentrant, closing)
  await assert.rejects(
    service.transcribe(request),
    (error) => error instanceof AppError && error.code === 'UNAVAILABLE'
  )
  finished.resolve({ ...success, aborted: true, success: false })
  await closing
  await run
  assert.deepEqual(await readdir(root), [])
  await assert.rejects(
    service.transcribe(request),
    (error) => error instanceof AppError && error.code === 'UNAVAILABLE'
  )
})

test('shutdown during temporary directory creation waits and prevents CLI startup', async () => {
  const entered = deferred()
  const release = deferred()
  let executed = false
  const root = await mkdtemp(join(tmpdir(), 'desktop-speech-pending-'))
  roots.push(root)
  const { service } = await fixture({
    createTempDir: async () => {
      entered.resolve()
      await release.promise
      return mkdtemp(join(root, 'recording-'))
    },
    runCli: async () => {
      executed = true
      return success
    },
  })
  const run = assert.rejects(service.transcribe(request), { name: 'AbortError' })
  await entered.promise
  let closed = false
  const closing = service.dispose().then(() => {
    closed = true
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(closed, false)
  release.resolve()
  await closing
  await run
  assert.equal(executed, false)
  assert.deepEqual(await readdir(root), [])
})

test('timeout and launch failure remove temporary audio while incomplete process cleanup retains it', async () => {
  for (const [result, code] of [
    [{ ...success, timedOut: true, success: false }, 'TIMEOUT'],
    [{ ...success, exitCode: 1, success: false }, 'UNKNOWN'],
    [{ ...success, cleanupIncomplete: true }, 'UNKNOWN'],
    [null, 'UNKNOWN'],
  ] as const) {
    const { root, service } = await fixture({
      runCli: async () => {
        if (!result) throw new Error('spawn failed')
        return result
      },
    })
    await assert.rejects(
      service.transcribe(request),
      (error) => error instanceof AppError && error.code === code
    )
    assert.equal((await readdir(root)).length, result?.cleanupIncomplete ? 1 : 0)
  }
})

test('disposal before the pending run starts never consults runtime or opens files', async () => {
  let lookedUp = false
  const { root, service } = await fixture({
    resolveRuntime: () => {
      lookedUp = true
      return null
    },
  })
  const run = assert.rejects(service.transcribe(request), { name: 'AbortError' })
  await service.dispose()
  await run
  assert.equal(lookedUp, false)
  assert.deepEqual(await readdir(root), [])
})

test(
  'current Platform native execution preserves literal paths and settles process cancellation before cleanup',
  { skip: process.platform === 'win32', timeout: 15_000 },
  async () => {
    let held = false
    let receipt: ShellCommandResult | undefined
    const { root, runtime, service } = await fixture({
      runCli: async (runtime, args, signal) => {
        const host = createLocalShellHost({ cwd: runtime.packageRoot })
        const code = `
        const fs = require('node:fs');
        const args = process.argv.slice(1);
        const input = args[args.indexOf('--file') + 1];
        const output = args[args.indexOf('--output-file') + 1];
        if (args[args.indexOf('--language') + 1] !== 'zh') process.exit(4);
        if (args[args.indexOf('--model') + 1] !== ${JSON.stringify(runtime.modelPath)}) process.exit(5);
        if (!fs.existsSync(input)) process.exit(6);
        ${
          held
            ? `
          process.on('SIGTERM', () => setTimeout(() => process.exit(fs.existsSync(input) ? 0 : 7), 80));
          fs.writeFileSync('ready.pid', String(process.pid));
          setTimeout(() => process.exit(8), 10000);
        `
            : `fs.writeFileSync(output + '.txt', '  native transcript  ');`
        }
      `
        try {
          receipt = await host.runCommand(
            'speech-test',
            {
              nativeCommand: { file: process.execPath, args: ['-e', code, '--', ...args] },
              timeoutMs: 5000,
              background: false,
            },
            false,
            signal
          )
          return receipt
        } finally {
          await host.dispose()
        }
      },
    })
    assert.deepEqual(await service.transcribe(request), { text: 'native transcript' })
    assert.deepEqual(await readdir(root), [])
    held = true
    const run = assert.rejects(service.transcribe(request), { name: 'AbortError' })
    const pidFile = join(runtime.packageRoot, 'ready.pid')
    const deadline = Date.now() + 5000
    while (!existsSync(pidFile) && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(existsSync(pidFile), true)
    const pid = Number(await readFile(pidFile, 'utf8'))
    await service.interrupt()
    await run
    assert.equal(receipt?.aborted, true)
    assert.equal(receipt?.cleanupIncomplete, false)
    assert.equal(receipt?.exitCode, 0)
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
    assert.deepEqual(await readdir(root), ['ready.pid'])
  }
)

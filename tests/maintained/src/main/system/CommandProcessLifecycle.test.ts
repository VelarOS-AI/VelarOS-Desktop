import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { CommandHelper } from '@main/host/commands/CommandHelper'
import { CommandProcessRunner } from '@main/host/commands/ProcessRunner'

class FixtureHelper extends CommandHelper {
  constructor(
    private readonly source: string,
    private readonly beforeReady?: () => void
  ) {
    super()
  }
  override async getShellSpec(): ReturnType<CommandHelper['getShellSpec']> {
    await Promise.resolve()
    this.beforeReady?.()
    return {
      file: process.execPath,
      args: ['-e', this.source],
      env: { ...process.env },
      shell: {
        kind: 'posix',
        name: 'fixture',
        shellPath: process.execPath,
        args: ['-e'],
        readiness: 'ready',
        version: null,
        recommendation: null,
      },
    }
  }
}

test('foreground and background cancellation during readiness prevent launch', async () => {
  const controller = new AbortController()
  const runner = new CommandProcessRunner(
    new FixtureHelper('throw new Error("should never launch")', () =>
      controller.abort(new Error('cancelled before ready'))
    )
  )
  await assert.rejects(
    runner.runForeground({
      command: 'fixture',
      cwd: process.cwd(),
      env: {},
      timeoutMs: 1_000,
      outputLogPrefix: 'cancel',
      timerName: 'cancel',
      sandbox: { mode: 'off' },
      abortSignal: controller.signal,
    }),
    /cancelled before ready/
  )
  await assert.rejects(
    runner.launchBackground({
      command: 'fixture',
      cwd: process.cwd(),
      env: {},
      logPath: join(tmpdir(), 'must-never-open.log'),
      unsupportedMessage: 'unused',
      sandbox: { mode: 'off' },
      abortSignal: controller.signal,
    }),
    /cancelled before ready/
  )
})

test('background completion reports final exit and capture after the log is closed', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-background-completion-'))
  const runner = new CommandProcessRunner(
    new FixtureHelper("process.stdout.write('完成🙂');process.exitCode=7")
  )
  let complete!: (
    value: Parameters<
      NonNullable<Parameters<CommandProcessRunner['launchBackground']>[0]['onCompletion']>
    >[0]
  ) => void
  const completion = new Promise<Parameters<typeof complete>[0]>((resolve) => {
    complete = resolve
  })
  try {
    const launched = await runner.launchBackground({
      command: 'fixture',
      cwd: process.cwd(),
      env: {},
      logPath: join(directory, 'output.log'),
      unsupportedMessage: 'unused',
      sandbox: { mode: 'off' },
      onCompletion: complete,
    })
    assert.ok(launched.pid)
    const result = await completion
    assert.equal(result.exitCode, 7)
    assert.equal(result.success, false)
    assert.equal(result.stdout, '完成🙂')
    assert.equal(result.capture?.status, 'complete')
    assert.equal(result.capture?.decodeErrors, 0)
    assert.equal(await readFile(result.logPath!, 'utf8'), '完成🙂')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('background spawn failure cannot return an accepted running PID', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-background-spawn-error-'))
  const runner = new CommandProcessRunner(new FixtureHelper('process.exit(0)'))
  try {
    const result = await runner.launchBackground({
      command: 'fixture',
      cwd: join(directory, 'missing'),
      env: {},
      logPath: join(directory, 'output.log'),
      unsupportedMessage: 'unused',
      sandbox: { mode: 'off' },
    })
    assert.equal(result.success, false)
    assert.equal(result.pid, null)
    assert.ok(result.spawnError)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('foreground stdin delivers Unicode and NUL exactly and closes empty or omitted input', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-foreground-stdin-'))
  try {
    const source =
      "process.stdin.setEncoding('utf8');let value='';process.stdin.on('data',chunk=>value+=chunk);process.stdin.on('end',()=>process.stdout.write(value))"
    for (const stdin of [undefined, '', '路径/中文.ts\0literal\\n🙂\r\n'.repeat(512)]) {
      const runner = new CommandProcessRunner(new FixtureHelper(source))
      const result = await runner.runForeground({
        command: 'stdin fixture',
        cwd: directory,
        env: {},
        stdin,
        timeoutMs: 5000,
        outputLogPrefix: 'stdin',
        outputLogDir: directory,
        timerName: 'stdin',
        maxOutputChars: 65536,
        sandbox: { mode: 'off' },
      })
      assert.equal(result.success, true)
      assert.equal(result.exitCode, 0)
      assert.equal(result.stdout, stdin ?? '')
      assert.equal(result.timedOut, false)
      assert.equal(result.capture?.decodeErrors, 0)
      assert.equal(result.capture?.status, 'complete')
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('foreground early exit and spawn failure settle safely while large stdin is pending', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-foreground-stdin-exit-'))
  try {
    for (const exitCode of [0, 7]) {
      const runner = new CommandProcessRunner(
        new FixtureHelper(`process.stdout.write('done');process.exit(${exitCode})`)
      )
      const result = await runner.runForeground({
        command: 'early exit fixture',
        cwd: directory,
        env: {},
        stdin: '中文🙂'.repeat(256 * 1024),
        timeoutMs: 5000,
        outputLogPrefix: 'stdin-exit',
        outputLogDir: directory,
        timerName: 'stdin-exit',
        sandbox: { mode: 'off' },
      })
      assert.equal(result.exitCode, exitCode)
      assert.equal(result.success, exitCode === 0)
      assert.equal(result.stdout, 'done')
      assert.equal(result.timedOut, false)
      assert.equal(result.spawnError, null)
      assert.equal(result.cleanupIncomplete, false)
    }
    const runner = new CommandProcessRunner(new FixtureHelper('process.exit(0)'))
    const failed = await runner.runForeground({
      command: 'spawn failure fixture',
      cwd: join(directory, 'missing'),
      env: {},
      stdin: 'input',
      timeoutMs: 5000,
      outputLogPrefix: 'stdin-failure',
      outputLogDir: directory,
      timerName: 'stdin-failure',
      sandbox: { mode: 'off' },
    })
    assert.equal(failed.success, false)
    assert.ok(failed.spawnError)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

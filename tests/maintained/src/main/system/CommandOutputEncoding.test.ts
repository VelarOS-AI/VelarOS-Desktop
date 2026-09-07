import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { spyOn } from 'bun:test'

import { CommandHelper } from '@main/host/commands/CommandHelper'
import { createSystemOutputDecoder as createCommandOutputDecoder } from '@velaros-ai/system/execution'
import { CommandProcessRunner } from '@main/host/commands/ProcessRunner'
import { runCliCommand } from '@main/ports/cli/runner'
import { shellEnvService } from '@main/storage/core/ShellEnv'
import { CommandRunner } from '@mods/project/main/project/CommandRunner'
import { PathResolver } from '@mods/project/main/project/PathResolver'
import type { WorkspaceProjectCommandOutputEvent } from '@velaros/ipc'

const Stdout = '中文🙂\n'
const Stderr = '错误🚨\n'

void test('decoder distinguishes malformed bytes from a valid replacement character', () => {
  const decoder = createCommandOutputDecoder()
  const valid = Buffer.from('中�🙂')
  let output = ''
  for (const byte of valid) output += decoder.write(Buffer.from([byte]))
  output += decoder.end()
  assert.equal(output, '中�🙂')
  assert.equal(decoder.decodeErrors, 0)
  const malformed = createCommandOutputDecoder()
  assert.equal(malformed.write(Buffer.from([0xc0, 0xaf])), '��')
  assert.equal(malformed.decodeErrors, 2)
})

// Separate writes let real child pipes split UTF-8 characters, with both streams active.
const EmitSplitUtf8 = `
const stdout = Buffer.from(${JSON.stringify(Stdout)});
const stderr = Buffer.from(${JSON.stringify(Stderr)});
let offset = 0;
const timer = setInterval(() => {
  process.stdout.write(stdout.subarray(offset, offset + 1));
  process.stderr.write(stderr.subarray(offset, offset + 1));
  offset += 1;
  if (offset === stdout.length) clearInterval(timer);
}, 10);
`

class Utf8CommandHelper extends CommandHelper {
  constructor(private readonly source = EmitSplitUtf8) {
    super()
  }
  override async getShellSpec(): ReturnType<CommandHelper['getShellSpec']> {
    return {
      file: process.execPath,
      args: ['-e', this.source],
      env: { ...process.env },
      shell: {
        kind: 'posix',
        name: '测试执行器',
        shellPath: process.execPath,
        args: ['-e'],
        readiness: 'ready',
        version: null,
        recommendation: null,
      },
    }
  }
}

void test('project console preserves split Chinese and emoji in results and live events', async () => {
  const events: WorkspaceProjectCommandOutputEvent[] = []
  const runner = new CommandRunner(new PathResolver(), new Utf8CommandHelper())
  const result = await runner.runCommand(
    { projectRoot: process.cwd(), sessionId: 'utf8-test', command: 'emit-utf8' },
    (event) => {
      events.push(event)
      runner.getCommandRun({
        sessionId: 'utf8-test',
        runId: event.runId,
        acknowledgeSequence: event.sequence,
        afterSequence: event.sequence,
      })
    }
  )

  assert.equal(result.success, true)
  assert.equal(result.stdout, Stdout)
  assert.equal(result.stderr, Stderr)
  assert.equal(events.at(-1)?.snapshot?.stdout, Stdout)
  assert.equal(events.at(-1)?.snapshot?.stderr, Stderr)
  assert.equal(events.at(-1)?.closed, true)
  assert.ok(
    events.every((event, index) => index === 0 || event.sequence! > events[index - 1]!.sequence!)
  )
  assert.equal(result.capture?.decodeErrors, 0)
  if (result.logPath) await rm(result.logPath, { force: true })
})

for (const { limit, stdout, stderr } of [
  { limit: 4, stdout: '文🙂\n', stderr: '误🚨\n' },
  { limit: 2, stdout: '\n', stderr: '\n' },
]) {
  void test(`foreground output respects ${limit} characters without splitting emoji and retains the full log`, async () => {
    const logDir = await mkdtemp(join(tmpdir(), 'velaros-command-utf8-'))
    try {
      const runner = new CommandProcessRunner(new Utf8CommandHelper())
      const result = await runner.runForeground({
        command: 'emit-utf8',
        cwd: process.cwd(),
        env: { ...process.env },
        shellPath: process.execPath,
        maxOutputChars: limit,
        timeoutMs: 5_000,
        outputLogPrefix: 'utf8',
        outputLogDir: logDir,
        timerName: 'utf8-test',
        sandbox: { mode: 'off' },
      })

      assert.equal(result.success, true)
      assert.equal(result.stdout, stdout)
      assert.equal(result.stderr, stderr)
      assert.ok(result.stdout.length <= limit)
      assert.ok(result.stderr.length <= limit)
      assert.equal(result.truncated, true)
      assert.ok(result.logPath)
      const log = await readFile(result.logPath, 'utf8')
      assert.deepEqual([...log].sort(), [...`${Stdout}${Stderr}`].sort())
    } finally {
      await rm(logDir, { recursive: true, force: true })
    }
  })
}

void test('CLI output decodes each stream independently and flushes an incomplete final character', async () => {
  const environment = spyOn(shellEnvService, 'getShellEnv').mockResolvedValue({ ...process.env })
  try {
    const result = await runCliCommand({
      executable: process.execPath,
      args: [
        '-e',
        `${EmitSplitUtf8}\nprocess.once('beforeExit', () => { process.stdout.write(Buffer.from([0xe7])); process.exitCode = 7; });`,
      ],
      timeoutMs: 5_000,
    })

    assert.equal(result.stdout, `${Stdout}�`)
    assert.equal(result.stderr, Stderr)
    assert.equal(result.exitCode, 7)
    assert.equal(result.timedOut, false)
    assert.equal(result.capture?.decodeErrors, 1)
  } finally {
    environment.mockRestore()
  }
})

void test('console output waits for acknowledgement and its final snapshot is recoverable', async () => {
  const runner = new CommandRunner(new PathResolver(), new Utf8CommandHelper())
  const events: WorkspaceProjectCommandOutputEvent[] = []
  const result = await runner.runCommand(
    {
      projectRoot: process.cwd(),
      sessionId: 'recover',
      runId: 'recover-run',
      command: 'emit-utf8',
    },
    (event) => events.push(event)
  )
  assert.equal(events.length, 1)
  const recovered = runner.getCommandRun({
    sessionId: 'recover',
    runId: 'recover-run',
    afterSequence: events[0]!.sequence,
    acknowledgeSequence: events[0]!.sequence,
  })
  assert.equal(recovered?.running, false)
  assert.equal(recovered?.stdout, Stdout)
  assert.ok(recovered!.sequence > events[0]!.sequence!)
  assert.throws(
    () => runner.getCommandRun({ sessionId: 'another', runId: 'recover-run' }),
    /无法访问/u
  )
  if (result.logPath) await rm(result.logPath, { force: true })
})

void test('console cancellation reaches the managed process and preserves a terminal result', async () => {
  const runner = new CommandRunner(
    new PathResolver(),
    new Utf8CommandHelper('process.stdout.write("ready"); setTimeout(() => {}, 2000)')
  )
  const result = await runner.runCommand(
    {
      projectRoot: process.cwd(),
      sessionId: 'cancel',
      runId: 'cancel-run',
      command: 'wait-for-cancel',
      timeoutMs: 5_000,
    },
    (event) => {
      runner.cancelCommand({ sessionId: 'cancel', runId: event.runId })
    }
  )
  assert.equal(result.aborted, true)
  assert.equal(result.success, false)
  assert.equal(result.cleanupIncomplete, false)
  assert.equal(runner.getCommandRun({ sessionId: 'cancel', runId: 'cancel-run' })?.running, false)
  if (result.logPath) await rm(result.logPath, { force: true })
})

void test('a reattached console receives later output and completion after the old receiver stopped acknowledging', async () => {
  const runner = new CommandRunner(
    new PathResolver(),
    new Utf8CommandHelper(
      'process.stdout.write("first"); setTimeout(() => process.stdout.write("second"), 120); setTimeout(() => {}, 220)'
    )
  )
  const recovered: WorkspaceProjectCommandOutputEvent[] = []
  const result = await runner.runCommand(
    {
      projectRoot: process.cwd(),
      sessionId: 'reattach',
      runId: 'reattach-run',
      command: 'emit-stages',
    },
    () => {
      runner.getCommandRun({ sessionId: 'reattach', runId: 'reattach-run' }, (event) => {
        recovered.push(event)
        runner.getCommandRun({
          sessionId: 'reattach',
          runId: event.runId,
          afterSequence: event.sequence,
          acknowledgeSequence: event.sequence,
        })
      })
    }
  )
  assert.equal(result.success, true)
  assert.equal(recovered.at(-1)?.snapshot?.stdout, 'firstsecond')
  assert.equal(recovered.at(-1)?.closed, true)
  if (result.logPath) await rm(result.logPath, { force: true })
})

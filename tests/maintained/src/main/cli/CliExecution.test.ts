import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shellEnvironment } from '@main/platform/bootstrap/assembly/SharedResources'
import { cliService } from '@main/platform/bootstrap/assembly/Services'

test('does not launch when cancellation arrives during environment lookup', async () => {
  const controller = new AbortController()
  const originalEnvironment = shellEnvironment.getEnvironment
  shellEnvironment.getEnvironment = (signal) => {
    assert.ok(signal)
    return new Promise((_resolve, reject) => {
      signal!.addEventListener('abort', () => reject(signal!.reason), { once: true })
      queueMicrotask(() => controller.abort(new Error('cancelled during environment lookup')))
    })
  }
  try {
    await assert.rejects(
      cliService.run({
        executable: '/fixture/should-never-be-spawned',
        signal: controller.signal,
      }),
      /cancelled during environment lookup/
    )
  } finally {
    shellEnvironment.getEnvironment = originalEnvironment
  }
})

test('observes a real exit code after stdin EOF and bounds timeout cleanup', async () => {
  const originalEnvironment = shellEnvironment.getEnvironment
  shellEnvironment.getEnvironment = async () => ({ ...process.env })
  try {
    const completed = await cliService.run({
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
    const timedOut = await cliService.run({
      executable: process.execPath,
      args: ['-e', 'setInterval(()=>{},1000)'],
      timeoutMs: 30,
    })
    assert.equal(timedOut.timedOut, true)
    assert.equal(timedOut.cleanupIncomplete, false)
    assert.ok(timedOut.durationMs < 6_000)
  } finally {
    shellEnvironment.getEnvironment = originalEnvironment
  }
})

test('the application CLI adapter forwards literal argv, stdin and per-command environment deletion', async () => {
  const originalEnvironment = shellEnvironment.getEnvironment
  shellEnvironment.getEnvironment = async () => ({
    ...process.env,
    CLI_DELETE: 'old',
    CLI_RETAIN: 'retained',
  })
  const literal = '$(echo must-not-run); "quoted" 中文'
  try {
    const result = await cliService.run({
      executable: process.execPath,
      args: [
        '-e',
        "let text='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>text+=chunk);process.stdin.on('end',()=>process.stdout.write(JSON.stringify({text,arg:process.argv[1],removed:Object.hasOwn(process.env,'CLI_DELETE'),retained:process.env.CLI_RETAIN})))",
        literal,
      ],
      input: '中文输入🙂\n',
      env: { CLI_DELETE: undefined },
      timeoutMs: 5_000,
    })
    assert.deepEqual(JSON.parse(result.stdout), {
      text: '中文输入🙂\n',
      arg: literal,
      removed: false,
      retained: 'retained',
    })
    assert.equal(result.cleanupIncomplete, false)
    assert.equal(result.capture?.decodeErrors, 0)
  } finally {
    shellEnvironment.getEnvironment = originalEnvironment
  }
})

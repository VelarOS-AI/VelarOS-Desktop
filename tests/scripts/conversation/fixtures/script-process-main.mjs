import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { app, utilityProcess } from 'electron'

if (process.env.VELAROS_SCRIPT_TEST_DATA) {
  mkdirSync(process.env.VELAROS_SCRIPT_TEST_DATA, { recursive: true })
  app.setPath('userData', process.env.VELAROS_SCRIPT_TEST_DATA)
}

// 只观察真实 Electron 子进程的生命周期；进程、IPC、QuickJS 与运行器全部使用生产实现。
const launched = []
const originalFork = utilityProcess.fork.bind(utilityProcess)
utilityProcess.fork = (...args) => {
  const child = originalFork(...args)
  const observed = { child, pid: undefined, exited: false }
  launched.push(observed)
  child.once('spawn', () => {
    observed.pid = child.pid
    process.stdout.write(`SCRIPT_PROCESS_SPAWN ${child.pid}\n`)
  })
  child.once('exit', (code) => {
    observed.exited = true
    process.stdout.write(`SCRIPT_PROCESS_EXIT ${code}\n`)
  })
  child.on('message', (message) =>
    process.stdout.write(`SCRIPT_PROCESS_MESSAGE ${message?.type}\n`)
  )
  child.stderr?.once('end', () => process.stdout.write('SCRIPT_PROCESS_STDERR_END\n'))
  child.stderr?.once('close', () => process.stdout.write('SCRIPT_PROCESS_STDERR_CLOSE\n'))
  return child
}

const cases = []
const request = (source, options = {}) => ({
  source,
  modules: {},
  blobs: {},
  input: null,
  operations: {},
  timeoutMs: 5_000,
  ...options,
})
const unexpectedDispatch = async () => {
  assert.fail('program must not call a host capability')
}

async function scenario(name, run, expectedProcesses = 1) {
  const first = launched.length
  process.stdout.write(`SCRIPT_PROCESS_BEGIN ${name}\n`)
  await run()
  const children = launched.slice(first)
  assert.equal(children.length, expectedProcesses, name)
  for (const observed of children) {
    assert.equal(observed.exited, true, `${name}: run resolved before utility exit`)
    assert.equal(observed.child.pid, undefined, `${name}: utility PID remains after completion`)
    if (observed.pid)
      assert.throws(
        () => process.kill(observed.pid, 0),
        { code: 'ESRCH' },
        `${name}: utility still alive`
      )
  }
  cases.push({ name, processes: children.length, released: true })
  process.stdout.write(`SCRIPT_PROCESS_CASE ${name}\n`)
}

async function main() {
  await app.whenReady()
  process.stdout.write('SCRIPT_PROCESS_READY\n')
  const { createDesktopScriptRunner } = await import('./runner.mjs')
  const runner = createDesktopScriptRunner({
    workerPath: fileURLToPath(new URL('./script-worker.mjs', import.meta.url)),
  })

  await scenario('computation-host-call-output', async () => {
    const calls = []
    const liveLogs = []
    const outcome = await runner.run(
      request(
        `
      import { input, blobs } from 'velaros:program';
      import { add } from 'velaros:math';
      import { output } from 'velaros';
      const value = await add({ left: input.left, right: 21 * 2 - 20 });
      console.log(blobs.label, value);
      const answer = { value, isolated: typeof process === 'undefined' && typeof require === 'undefined' };
      output(answer, { key: 'sum' });
      export default answer;
    `,
        { input: { left: 20 }, blobs: { label: 'computed' }, operations: { math: ['add'] } }
      ),
      async (call, holdClock) => {
        calls.push(call)
        const release = holdClock()
        try {
          return { value: call.input.left + call.input.right }
        } finally {
          release()
        }
      },
      (line) => liveLogs.push(line)
    )
    assert.equal(outcome.ok, true, JSON.stringify(outcome))
    assert.deepEqual(outcome.value, { default: { value: 42, isolated: true } })
    assert.deepEqual(liveLogs, ['computed 42'])
    assert.deepEqual(outcome.logs, liveLogs)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].namespace, 'math')
    assert.equal(calls[0].operation, 'add')
    assert.deepEqual(calls[0].input, { left: 20, right: 22 })
    assert.deepEqual(
      outcome.output.blocks.map(({ key, value }) => ({ key, value })),
      [{ key: 'sum', value: { value: 42, isolated: true } }]
    )
  })

  await scenario('program-error', async () => {
    const outcome = await runner.run(
      request("throw new Error('fixture synchronous failure')"),
      unexpectedDispatch,
      () => {}
    )
    assert.equal(outcome.ok, false)
    assert.equal(outcome.error.code, 'PROGRAM_ERROR')
    assert.match(outcome.error.message, /fixture synchronous failure/u)
  })

  await scenario('timeout', async () => {
    const started = Date.now()
    const outcome = await runner.run(
      request('while (true) {}', { timeoutMs: 1_000 }),
      unexpectedDispatch,
      () => {}
    )
    assert.equal(outcome.ok, false)
    assert.equal(outcome.error.code, 'TIMEOUT')
    assert.ok(Date.now() - started < 5_000, 'infinite loop exceeded bounded cancellation time')
  })

  await scenario(
    'abort-before-run',
    async () => {
      const controller = new AbortController()
      controller.abort()
      const outcome = await runner.run(
        request('export default 1'),
        unexpectedDispatch,
        () => {},
        controller.signal
      )
      assert.equal(outcome.ok, false)
      assert.equal(outcome.error.code, 'ABORTED')
    },
    0
  )

  await scenario('abort-running', async () => {
    const controller = new AbortController()
    const liveLogs = []
    const outcome = await runner.run(
      request("console.log('started'); while (true) {}"),
      unexpectedDispatch,
      (line) => {
        liveLogs.push(line)
        controller.abort()
      },
      controller.signal
    )
    assert.deepEqual(liveLogs, ['started'])
    assert.equal(outcome.ok, false)
    assert.equal(outcome.error.code, 'ABORTED')
  })

  await scenario('abort-before-spawn', async () => {
    const controller = new AbortController()
    const pending = runner.run(
      request('while (true) {}'),
      unexpectedDispatch,
      () => {},
      controller.signal
    )
    controller.abort()
    const outcome = await pending
    assert.equal(outcome.ok, false)
    assert.equal(outcome.error.code, 'ABORTED')
  })

  process.stdout.write(`SCRIPT_PROCESS_VERIFIED ${JSON.stringify({ cases })}\n`)
}

// Electron 在 ESM 入口求值完成后发出 ready；入口不能顶层等待该事件。
void main().then(
  () => app.exit(0),
  (error) => {
    process.stderr.write(`${error?.stack ?? error}\n`)
    for (const { child, exited } of launched) {
      if (!exited) child.kill()
    }
    app.exit(1)
  }
)

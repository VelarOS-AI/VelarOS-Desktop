import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CliService, type CliServiceOptions } from '@main/platform/application/services/CliService'

const result = {
  command: 'fixture',
  cwd: '/fixture',
  exitCode: 0,
  signal: null,
  stdout: 'done',
  stderr: '',
  durationMs: 1,
  timedOut: false,
  aborted: false,
  truncated: false,
  success: true,
  cleanupIncomplete: false,
  verification: { kind: 'unknown' as const, status: 'passed' as const, issues: [] },
}

function deferredExecution() {
  const pending = Promise.withResolvers<typeof result>()
  const signals: AbortSignal[] = []
  const execute: CliServiceOptions['execute'] = (_request, signal) => {
    signals.push(signal)
    return pending.promise
  }
  return { pending, signals, service: new CliService({ execute }) }
}

void test('captures request arguments before asynchronous execution and returns Platform evidence', async () => {
  const args = ['first']
  const env = { KEY: 'first' }
  const service = new CliService({
    execute: async (request) => {
      assert.deepEqual(request.args, ['first'])
      assert.deepEqual(request.env, { KEY: 'first' })
      return { ...result, cleanupIncomplete: true }
    },
  })
  const pending = service.run({ executable: 'fixture', targetId: 'engine', args, env })
  args[0] = 'changed'
  env.KEY = 'changed'
  const receipt = await pending
  assert.equal(receipt.targetId, 'engine')
  assert.equal(receipt.cleanupIncomplete, true)
  assert.deepEqual(receipt.args, ['first'])
  await service.dispose()
})

void test('cancellation before dispatch starts no native process and preserves its reason', async () => {
  let launched = 0
  const service = new CliService({
    execute: async () => {
      launched++
      return result
    },
  })
  const controller = new AbortController()
  const reason = new Error('user cancellation')
  const task = service.run({ executable: 'fixture', signal: controller.signal })
  controller.abort(reason)
  await assert.rejects(task, (error) => error === reason)
  assert.equal(launched, 0)
  await service.dispose()
})

void test('logout interrupts every command, waits for actual completion, and then accepts new work', async () => {
  const h = deferredExecution()
  const first = h.service.run({ executable: 'first' })
  const second = h.service.run({ executable: 'second' })
  await Promise.resolve()
  const interrupted = h.service.interrupt()
  assert.equal(h.service.interrupt(), interrupted)
  assert(h.signals.every((signal) => signal.aborted))
  let settled = false
  void interrupted.then(() => {
    settled = true
  })
  await assert.rejects(h.service.run({ executable: 'during logout' }), /stopping/u)
  assert.equal(settled, false)
  h.pending.resolve({ ...result, aborted: true, success: false })
  await Promise.all([first, second, interrupted])
  await h.service.run({ executable: 'after login' })
  assert.equal(h.signals.length, 3)
  assert.equal(h.signals[2].aborted, false)
  await h.service.dispose()
})

void test('quit closes admission immediately and shares one completion even when abort listeners reenter', async () => {
  const h = deferredExecution()
  const task = h.service.run({ executable: 'fixture' })
  await Promise.resolve()
  let reentrant: Promise<void> | undefined
  h.signals[0].addEventListener('abort', () => {
    reentrant = h.service.dispose()
  })
  const closing = h.service.dispose()
  assert.equal(reentrant, closing)
  assert.equal(h.service.dispose(), closing)
  await assert.rejects(h.service.run({ executable: 'too late' }), /stopping/u)
  h.pending.resolve(result)
  await task
  await closing
  await assert.rejects(h.service.run({ executable: 'still closed' }), /stopping/u)
})

void test('quit waits for a failed native request without an unhandled cleanup rejection', async () => {
  const h = deferredExecution()
  const task = h.service.run({ executable: 'fixture' })
  const failure = new Error('spawn failed')
  const rejected = assert.rejects(task, (error) => error === failure)
  await Promise.resolve()
  const closing = h.service.dispose()
  h.pending.reject(failure)
  await rejected
  await closing
})

void test('closing before a queued request runs prevents execution', async () => {
  let launched = false
  const service = new CliService({
    execute: async () => {
      launched = true
      return result
    },
  })
  const task = service.run({ executable: 'queued' })
  const rejected = assert.rejects(task, { name: 'AbortError' })
  await service.dispose()
  await rejected
  assert.equal(launched, false)
})

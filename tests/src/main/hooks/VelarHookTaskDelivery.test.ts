import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { describe, test } from 'node:test'

import type { ChatHookTaskSubmission } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { VelarHookTaskDeliveryRegistry } from '@main/adapters/hooks/VelarHookTaskDeliveryRegistry'

class Renderer extends EventEmitter {
  public readonly id = 7
  private destroyed = false
  public isDestroyed(): boolean {
    return this.destroyed
  }
  public destroy(): void {
    this.destroyed = true
    this.emit('destroyed')
  }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function delivery(
  registry: VelarHookTaskDeliveryRegistry,
  sender = new Renderer()
): {
  input: Parameters<VelarHookTaskDeliveryRegistry['deliver']>[0]
  submission: () => ChatHookTaskSubmission
  dispatchCount: () => number
} {
  let submission!: ChatHookTaskSubmission
  let count = 0
  return {
    input: {
      commandId: 'command-a',
      sessionId: 'session-a',
      fingerprint: 'task-a',
      sender,
      authorization: { assertCurrent: (): void => {} },
      dispatch: (value): void => {
        submission = value
        count += 1
      },
    },
    submission: () => submission,
    dispatchCount: () => count,
  }
}

void describe('Hook task submission receipts', () => {
  for (const replacement of ['navigation', 'crash'] as const) {
    void test(`${replacement} revokes an unsubmitted document ticket but preserves admitted work`, async () => {
      const registry = new VelarHookTaskDeliveryRegistry()
      const renderer = new Renderer()
      const task = delivery(registry, renderer)
      const replaceDocument = (): void => {
        if (replacement === 'navigation')
          renderer.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
        else renderer.emit('render-process-gone')
      }
      const receipt = registry.deliver(task.input)
      const stale = task.submission()
      const rejected = assert.rejects(receipt, /document was replaced or destroyed/u)
      renderer.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
      renderer.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
      assert.equal(registry.deliver(task.input), receipt)
      replaceDocument()
      await rejected
      assert.equal(renderer.eventNames().length, 0)
      assert.throws(() => registry.submit(renderer.id, stale, 'session-a', async () => {}), {
        code: 'CONFLICT',
      })
      const retried = registry.deliver(task.input)
      const completion = deferred()
      await registry.submit(renderer.id, task.submission(), 'session-a', async (onSubmitted) => {
        onSubmitted(completion.promise)
      })
      await retried
      assert.equal(renderer.eventNames().length, 0)
      replaceDocument()
      assert.equal(registry.deliver(task.input), retried)
      completion.resolve()
      await registry.close()
    })
  }

  void test('retains deduplication through the real completion after admission-only Chat_Send returns', async () => {
    const registry = new VelarHookTaskDeliveryRegistry(100, 0, 1)
    const task = delivery(registry)
    const accepted = registry.deliver(task.input)
    const completed = deferred()
    await registry.submit(7, task.submission(), 'session-a', async (onSubmitted) => {
      onSubmitted(completed.promise)
    })
    await accepted
    assert.equal(registry.deliver(task.input), accepted)
    assert.throws(() => registry.deliver({ ...task.input, commandId: 'command-b' }), /capacity/u)
    completed.resolve()
    await completed.promise
    await Promise.resolve()
    const next = registry.deliver({ ...task.input, commandId: 'command-b' })
    registry.fail(7, { ...task.submission(), error: 'probe finished' })
    await assert.rejects(next, /probe finished/u)
  })

  void test('waits for main admission, coalesces retries, and survives renderer reload after acceptance', async () => {
    const registry = new VelarHookTaskDeliveryRegistry()
    const renderer = new Renderer()
    const task = delivery(registry, renderer)
    const receipt = registry.deliver({ ...task.input, peerSessionId: 'source-a' })
    let accepted = false
    void receipt.then(() => {
      accepted = true
    })
    assert.equal(registry.deliver(task.input), receipt)
    assert.equal(task.dispatchCount(), 1)

    const admission = deferred()
    const run = deferred()
    let starts = 0
    const execution = registry.submit(
      renderer.id,
      task.submission(),
      'session-a',
      async (onSubmitted, authorization) => {
        assert.equal(authorization.peerSessionId, 'source-a')
        starts += 1
        await admission.promise
        onSubmitted(run.promise)
        await run.promise
      }
    )
    assert.equal(
      registry.submit(renderer.id, task.submission(), 'session-a', async () => {
        assert.fail('duplicate submission must not execute')
      }),
      execution
    )
    await Promise.resolve()
    assert.equal(accepted, false)
    admission.resolve()
    await receipt
    assert.equal(accepted, true)
    renderer.destroy()
    assert.equal(registry.deliver(task.input), receipt)
    assert.equal(starts, 1)
    run.resolve()
    await execution
  })

  void test('reports asynchronous admission errors without accepting the task', async () => {
    const registry = new VelarHookTaskDeliveryRegistry()
    const task = delivery(registry)
    const receipt = registry.deliver(task.input)
    const failedReceipt = assert.rejects(receipt, /invalid execution binding/u)
    const execution = registry.submit(7, task.submission(), 'session-a', async () => {
      await Promise.resolve()
      throw new Error('invalid execution binding')
    })
    await assert.rejects(execution, /invalid execution binding/u)
    await failedReceipt
  })

  void test('revokes timed out delivery tickets and accepts a retry only with its new ticket', async () => {
    const registry = new VelarHookTaskDeliveryRegistry(5)
    const task = delivery(registry)
    const receipt = registry.deliver(task.input)
    const stale = task.submission()
    await assert.rejects(receipt, /timed out/u)
    const retried = registry.deliver(task.input)
    assert.notEqual(task.submission().deliveryId, stale.deliveryId)
    assert.throws(
      () =>
        registry.submit(7, stale, 'session-a', async () => {
          assert.fail('stale renderer must not execute')
        }),
      /expired/u
    )
    await registry.submit(7, task.submission(), 'session-a', async (onSubmitted) => {
      onSubmitted(Promise.resolve())
    })
    await retried
  })

  void test('reports renderer preparation/destruction failures and ignores foreign acknowledgments', async () => {
    const registry = new VelarHookTaskDeliveryRegistry()
    const renderer = new Renderer()
    const task = delivery(registry, renderer)
    const receipt = registry.deliver(task.input)
    registry.fail(99, { ...task.submission(), error: 'foreign failure' })
    assert.throws(
      () => registry.submit(99, task.submission(), 'session-a', async () => {}),
      /renderer/u
    )
    registry.fail(renderer.id, { ...task.submission(), error: 'workspace preparation failed' })
    await assert.rejects(receipt, /workspace preparation failed/u)

    const retry = registry.deliver(task.input)
    renderer.destroy()
    await assert.rejects(retry, /destroyed/u)
  })

  void test('rejects command ID reuse for another task and preserves receipts at capacity', async () => {
    const registry = new VelarHookTaskDeliveryRegistry(100, 60_000, 1)
    const task = delivery(registry)
    const receipt = registry.deliver(task.input)
    assert.throws(
      () => registry.deliver({ ...task.input, fingerprint: 'another-task' }),
      /another task/u
    )
    await registry.submit(7, task.submission(), 'session-a', async (onSubmitted) => {
      onSubmitted(Promise.resolve())
    })
    await receipt
    assert.throws(() => registry.deliver({ ...task.input, commandId: 'command-b' }), /capacity/u)
    assert.equal(registry.deliver(task.input), receipt)
    assert.equal(task.dispatchCount(), 1)
  })

  void test('releases expired completed receipts and rechecks the original authorization before submission', async () => {
    const registry = new VelarHookTaskDeliveryRegistry(100, 0, 1)
    const task = delivery(registry)
    const receipt = registry.deliver(task.input)
    await registry.submit(7, task.submission(), 'session-a', async (onSubmitted) => {
      onSubmitted(Promise.resolve())
    })
    await receipt
    let authorized = true
    const next = registry.deliver({
      ...task.input,
      commandId: 'command-b',
      authorization: {
        assertCurrent: (): void => {
          if (!authorized) throw new Error('signed out')
        },
      },
    })
    authorized = false
    assert.throws(
      () => registry.submit(7, task.submission(), 'session-a', async () => {}),
      /signed out/u
    )
    registry.fail(7, { ...task.submission(), error: 'signed out' })
    await assert.rejects(next, /signed out/u)
  })
})

void test('logout revokes pending tickets, releases window listeners and permits a fresh delivery', async () => {
  const registry = new VelarHookTaskDeliveryRegistry()
  const renderer = new Renderer()
  const task = delivery(registry, renderer)
  const waiting = registry.deliver(task.input)
  const stale = task.submission()
  const cancelled = assert.rejects(waiting, { code: 'CANCELLED' })
  await registry.interrupt()
  await cancelled
  assert.equal(renderer.listenerCount('destroyed'), 0)
  assert.throws(() => registry.submit(7, stale, 'session-a', async () => {}), { code: 'CONFLICT' })
  const next = registry.deliver(task.input)
  const rejected = assert.rejects(next, { code: 'CANCELLED' })
  await registry.close()
  await rejected
  assert.throws(() => registry.deliver(task.input), { code: 'UNAVAILABLE' })
})

void test('interrupt prevents a queued submission from starting', async () => {
  const registry = new VelarHookTaskDeliveryRegistry()
  const task = delivery(registry)
  const waiting = registry.deliver(task.input)
  const cancelled = assert.rejects(waiting, { code: 'CANCELLED' })
  const submitting = registry.submit(7, task.submission(), 'session-a', async () => {
    assert.fail('must not start')
  })
  const rejected = assert.rejects(submitting, { code: 'UNAVAILABLE' })
  await registry.interrupt()
  await Promise.all([cancelled, rejected])
  await registry.close()
})

void test('close waits for the actual completed receipt after acceptance', async () => {
  const registry = new VelarHookTaskDeliveryRegistry()
  const task = delivery(registry)
  const waiting = registry.deliver(task.input)
  const completed = deferred()
  await registry.submit(7, task.submission(), 'session-a', async (submitted) => {
    submitted(completed.promise)
  })
  await waiting
  const closing = registry.close()
  assert.equal(registry.close(), closing)
  let closed = false
  void closing.then(() => {
    closed = true
  })
  await Promise.resolve()
  assert.equal(closed, false)
  completed.resolve()
  await closing
  assert.equal(closed, true)
})

void test('delayed admission receives a revoked lease and interrupt waits for it', async () => {
  const registry = new VelarHookTaskDeliveryRegistry()
  const task = delivery(registry)
  const waiting = registry.deliver(task.input)
  const entered = deferred()
  const release = deferred()
  const submitting = registry.submit(
    7,
    task.submission(),
    'session-a',
    async (_submitted, authorization) => {
      entered.resolve()
      await release.promise
      authorization.assertCurrent()
      assert.fail('late admission cannot start execution')
    }
  )
  const rejected = assert.rejects(submitting, { code: 'UNAVAILABLE' })
  const cancelled = assert.rejects(waiting, { code: 'CANCELLED' })
  await entered.promise
  const stopping = registry.interrupt()
  assert.equal(registry.interrupt(), stopping)
  let stopped = false
  void stopping.then(() => {
    stopped = true
  })
  await cancelled
  assert.equal(stopped, false)
  release.resolve()
  await stopping
  await rejected
  await registry.close()
})

void test('a cancelled source cannot create a ticket or consume capacity', async () => {
  const registry = new VelarHookTaskDeliveryRegistry(30_000, 0, 1)
  const task = delivery(registry)
  const controller = new AbortController()
  controller.abort(new AppError('CANCELLED', 'source stopped'))
  assert.throws(() => registry.deliver({ ...task.input, signal: controller.signal }), {
    code: 'CANCELLED',
  })
  assert.equal(task.dispatchCount(), 0)
  assert.equal(task.input.sender.isDestroyed(), false)
  const waiting = registry.deliver(task.input)
  registry.fail(7, { ...task.submission(), error: 'probe finished' })
  await assert.rejects(waiting, /probe finished/u)
  await registry.close()
})

void test('source cancellation releases the unsubmitted ticket and its document subscription immediately', async () => {
  const registry = new VelarHookTaskDeliveryRegistry(30_000, 0, 1)
  const sender = new Renderer()
  const task = delivery(registry, sender)
  const controller = new AbortController()
  const waiting = registry.deliver({ ...task.input, signal: controller.signal })
  const stale = task.submission()
  const rejected = assert.rejects(waiting, { code: 'CANCELLED' })
  controller.abort(new AppError('CANCELLED', 'source stopped'))
  await rejected
  assert.equal(sender.eventNames().length, 0)
  assert.throws(
    () => registry.submit(7, stale, 'session-a', async () => assert.fail('stale ticket')),
    { code: 'CONFLICT' }
  )
  const next = registry.deliver({ ...task.input, commandId: 'next' })
  registry.fail(7, { ...task.submission(), error: 'probe finished' })
  await assert.rejects(next, /probe finished/u)
  await registry.close()
})

void test('source cancellation during main admission revokes the same lease and retains the execution drain', async () => {
  const registry = new VelarHookTaskDeliveryRegistry()
  const task = delivery(registry)
  const controller = new AbortController()
  const waiting = registry.deliver({ ...task.input, signal: controller.signal })
  const entered = deferred()
  const release = deferred()
  const submitting = registry.submit(
    7,
    task.submission(),
    'session-a',
    async (_submitted, authorization, signal) => {
      assert.equal(signal, controller.signal)
      entered.resolve()
      await release.promise
      authorization.assertCurrent()
      assert.fail('cancelled admission cannot execute')
    }
  )
  const receiptRejected = assert.rejects(waiting, { code: 'CANCELLED' })
  const submissionRejected = assert.rejects(submitting, { code: 'CANCELLED' })
  await entered.promise
  controller.abort(new AppError('CANCELLED', 'source stopped'))
  release.resolve()
  await Promise.all([receiptRejected, submissionRejected])
  await registry.close()
})

void test('a source cancelled just after admission cannot erase the accepted receipt or completion drain', async () => {
  const registry = new VelarHookTaskDeliveryRegistry(30_000, 0, 1)
  const task = delivery(registry)
  const controller = new AbortController()
  const waiting = registry.deliver({ ...task.input, signal: controller.signal })
  const completed = deferred()
  await registry.submit(7, task.submission(), 'session-a', async (submitted, authorization) => {
    authorization.assertCurrent()
    // 模拟 Platform 已接纳，来源取消先于 ChatService 报告该事实的微任务。
    controller.abort(new AppError('CANCELLED', 'source stopped'))
    submitted(completed.promise)
    authorization.assertCurrent()
  })
  await waiting
  assert.equal(registry.deliver(task.input), waiting)
  let closed = false
  const closing = registry.close().then(() => {
    closed = true
  })
  await Promise.resolve()
  assert.equal(closed, false)
  completed.resolve()
  await closing
})

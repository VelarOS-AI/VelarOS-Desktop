import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { test, type TestContext } from 'node:test'

import type { VelarHookGuideBubbleInput, VelarHookGuideBubbleResult } from '@velaros/ipc'
import type { BrowserWindow } from 'electron'

import { HookBridge } from '@main/adapters/hooks/HookBridge'
import {
  HookGuideCommands,
  type HookGuideCommandsOptions,
} from '@main/adapters/hooks/HookGuideCommands'
import { VelarHookGuideRelay } from '@main/adapters/hooks/VelarHookGuideRelay'

const input = { title: 'Approve', body: 'Create a peer', timeoutMs: 30000 }
const bubble: VelarHookGuideBubbleInput = { title: 'Guide', body: 'Next step' }

function fixture(t: TestContext, ready = true) {
  const bridge = new HookBridge()
  const relay = new VelarHookGuideRelay()
  const published = new EventEmitter()
  const commands: Array<{ kind: string; bubbleId?: string }> = []
  const actions: string[] = []
  let current = true
  let destroyed = false
  const renderer = Object.assign(new EventEmitter(), { id: 1, isDestroyed: () => destroyed })
  const window = {
    webContents: renderer,
    isDestroyed: () => destroyed,
    isMinimized: () => true,
    isVisible: () => false,
    restore: () => actions.push('restore'),
    show: () => actions.push('show'),
    focus: () => actions.push('focus'),
  } as unknown as BrowserWindow
  if (ready) bridge.markReady(renderer)
  const authorization = {
    assertCurrent: () => {
      if (!current) throw new Error('lease revoked')
    },
  }
  const options: HookGuideCommandsOptions = {
    bridge,
    relay,
    renderer: {
      send: (_renderer, _channel, payload) => {
        const command = payload as { kind: string; bubbleId?: string }
        commands.push(command)
        if (command.kind === 'show') published.emit('show', command.bubbleId)
      },
    },
    resolveWindow: () => window,
    controlPlaneAccess: () => true,
  }
  t.after(() => {
    bridge.close()
    relay.dispose()
  })
  return {
    controller: new HookGuideCommands(options),
    options,
    authorization,
    relay,
    bridge,
    renderer,
    commands,
    actions,
    shown: async () => (await once(published, 'show'))[0] as string,
    revoke: () => {
      current = false
      bridge.reset()
      relay.clear()
    },
    destroy: () => {
      destroyed = true
      renderer.emit('destroyed')
    },
    answer: (id: string, result: Partial<VelarHookGuideBubbleResult> = {}) =>
      relay.submitResult({ bubbleId: id, kind: 'option', optionId: 'approve', ...result }),
  }
}

void test('show waits for a cold renderer before focusing and publishing the bubble', async (t) => {
  const f = fixture(t, false)
  const pending = f.controller.guideOp({ kind: 'guide_op', op: 'show', bubble }, f.authorization)
  assert.equal(f.commands.length, 0)
  assert.deepEqual(f.actions, [])
  f.bridge.markReady(f.renderer)
  const result = await pending
  assert.deepEqual(f.actions, ['restore', 'show', 'focus'])
  assert.equal(result.bubbleId, f.relay.currentBubbleId)
  assert.equal(f.commands[0]?.kind, 'show')
})

void test('logout during guide readiness wait does not register or publish a bubble', async (t) => {
  const f = fixture(t, false)
  const pending = f.controller.guideOp({ kind: 'guide_op', op: 'show', bubble }, f.authorization)
  f.revoke()
  await assert.rejects(pending, /lease revoked/)
  assert.equal(f.relay.currentBubbleId, null)
  assert.equal(f.commands.length, 0)
})

void test('destroyed window cannot receive a guide after readiness wait', async (t) => {
  const f = fixture(t, false)
  const pending = f.controller.guideOp({ kind: 'guide_op', op: 'show', bubble }, f.authorization)
  f.destroy()
  await assert.rejects(pending, /destroyed/)
  assert.equal(f.commands.length, 0)
})

void test('guide results are consumed once and hide releases the current bubble', async (t) => {
  const f = fixture(t)
  const { bubbleId } = await f.controller.guideOp(
    { kind: 'guide_op', op: 'show', bubble },
    f.authorization
  )
  f.answer(bubbleId as string, { kind: 'next' })
  const command = { kind: 'guide_op', op: 'wait_result', bubbleId: bubbleId as string } as const
  assert.equal((await f.controller.guideOp(command, f.authorization)).resolved, true)
  assert.equal((await f.controller.guideOp(command, f.authorization)).resolved, false)
  await f.controller.guideOp({ kind: 'guide_op', op: 'hide' }, f.authorization)
  assert.equal(f.relay.currentBubbleId, null)
  assert.equal(f.commands.at(-1)?.kind, 'hide')
})

void test('guide access is checked before registration and missing windows are explicit', async (t) => {
  const f = fixture(t)
  f.options.controlPlaneAccess = () => false
  await assert.rejects(
    f.controller.guideOp({ kind: 'guide_op', op: 'show', bubble }, f.authorization),
    /FEATURE_GATED/
  )
  assert.equal(f.commands.length, 0)
  f.options.controlPlaneAccess = () => true
  f.options.resolveWindow = () => null
  await assert.rejects(
    f.controller.guideOp({ kind: 'guide_op', op: 'show', bubble }, f.authorization),
    /No Velar main window/
  )
  assert.equal((await f.controller.requestApproval(input, f.authorization)).approved, false)
})

void test('approval uses a real option response and keeps current window visibility and focus', async (t) => {
  const f = fixture(t)
  const shown = f.shown()
  const pending = f.controller.requestApproval(input, f.authorization)
  const id = await shown
  assert.deepEqual(f.actions, [])
  assert.equal(f.answer(id), true)
  assert.deepEqual(await pending, { approved: true, reason: null })
  assert.equal(f.relay.currentBubbleId, null)
  assert.equal(f.commands.at(-1)?.kind, 'hide')
  assert.equal(f.renderer.listenerCount('destroyed'), 1) // bridge readiness is the remaining owner
})

for (const kind of ['input', 'next', 'dismiss'] as const) {
  void test(`an ${kind} result carrying optionId does not approve peer creation`, async (t) => {
    const f = fixture(t)
    const shown = f.shown()
    const pending = f.controller.requestApproval(input, f.authorization)
    f.answer(await shown, { kind })
    assert.equal((await pending).approved, false)
  })
}

void test('a new guide supersedes approval without old cleanup hiding or clearing the new bubble', async (t) => {
  const f = fixture(t)
  const shown = f.shown()
  const pending = f.controller.requestApproval(input, f.authorization)
  const oldId = await shown
  const next = await f.controller.guideOp({ kind: 'guide_op', op: 'show', bubble }, f.authorization)
  assert.equal((await pending).approved, false)
  assert.equal(f.relay.currentBubbleId, next.bubbleId)
  assert.equal(
    f.commands.some((command) => command.kind === 'hide'),
    false
  )
  assert.equal(f.answer(oldId), false)
  assert.equal(f.answer(next.bubbleId as string), true)
})

void test('concurrent peer approvals retain only the newer request and its answer', async (t) => {
  const f = fixture(t)
  const shown1 = f.shown()
  const first = f.controller.requestApproval(input, f.authorization)
  const firstId = await shown1
  const shown2 = f.shown()
  const second = f.controller.requestApproval(input, f.authorization)
  const secondId = await shown2
  assert.notEqual(secondId, firstId)
  assert.equal((await first).approved, false)
  assert.equal(f.relay.currentBubbleId, secondId)
  assert.equal(
    f.commands.some((command) => command.kind === 'hide'),
    false
  )
  f.answer(secondId)
  assert.equal((await second).approved, true)
  assert.equal(f.commands.filter((command) => command.kind === 'hide').length, 1)
})

void test('an answer superseded before its waiter resumes cannot approve a new peer', async (t) => {
  const f = fixture(t)
  const shown = f.shown()
  const pending = f.controller.requestApproval(input, f.authorization)
  f.answer(await shown)
  f.relay.register('replacement')
  assert.equal((await pending).approved, false)
  assert.equal(f.relay.currentBubbleId, 'replacement')
  assert.equal(
    f.commands.some((command) => command.kind === 'hide'),
    false
  )
})

void test('destroying the approval window releases its waiter and listener', async (t) => {
  const f = fixture(t)
  const shown = f.shown()
  const pending = f.controller.requestApproval(input, f.authorization)
  await shown
  f.destroy()
  await assert.rejects(pending, /destroyed/)
  assert.equal(f.relay.currentBubbleId, null)
  assert.equal(f.renderer.listenerCount('destroyed'), 0)
  assert.equal(
    f.commands.some((command) => command.kind === 'hide'),
    false
  )
})

for (const replacement of ['navigation', 'crash'] as const) {
  void test(`${replacement} ends approval without carrying an old answer into the next document`, async (t) => {
    const f = fixture(t)
    const shown = f.shown()
    const pending = f.controller.requestApproval(input, f.authorization)
    const bubbleId = await shown
    if (replacement === 'navigation')
      f.renderer.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    else f.renderer.emit('render-process-gone')
    assert.equal((await pending).approved, false)
    assert.equal(f.answer(bubbleId), false)
    assert.equal(f.relay.currentBubbleId, null)
    assert.equal(f.renderer.eventNames().length, 0)
    assert.equal(
      f.commands.some((command) => command.kind === 'hide'),
      false
    )
  })
}

void test('logout and late approval cannot resume a pending peer request', async (t) => {
  const f = fixture(t)
  const shown = f.shown()
  const pending = f.controller.requestApproval(input, f.authorization)
  const id = await shown
  f.revoke()
  assert.equal(f.answer(id), false)
  await assert.rejects(pending, /lease revoked/)
  assert.equal(f.renderer.listenerCount('destroyed'), 0)
})

void test('application shutdown ends approval waiting and rejects new local guide work', async (t) => {
  const f = fixture(t)
  const shown = f.shown()
  const pending = f.controller.requestApproval(input, f.authorization)
  await shown
  f.bridge.close()
  f.relay.dispose()
  await assert.rejects(pending, /closed/)
  await assert.rejects(f.controller.requestApproval(input, f.authorization), /closed/)
  assert.equal(f.renderer.listenerCount('destroyed'), 0)
})

void test('native send failure releases the bubble before reporting failure', async (t) => {
  const f = fixture(t)
  f.options.renderer.send = () => {
    throw new Error('send failed')
  }
  await assert.rejects(f.controller.requestApproval(input, f.authorization), /send failed/)
  assert.equal(f.relay.currentBubbleId, null)
  assert.equal(f.renderer.listenerCount('destroyed'), 1)
})

void test('an expired approval rejects peer creation and releases only its own bubble', async (t) => {
  const f = fixture(t)
  const result = await f.controller.requestApproval({ ...input, timeoutMs: 1 }, f.authorization)
  assert.equal(result.approved, false)
  assert.equal(f.relay.currentBubbleId, null)
  assert.equal(f.commands.filter((command) => command.kind === 'hide').length, 1)
  assert.equal(f.renderer.listenerCount('destroyed'), 1)
})

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test, type TestContext } from 'node:test'

import type { VelarHookGuideBubbleInput } from '@velaros/ipc'
import type { BrowserWindow } from 'electron'

import { HookBridge } from '@main/adapters/hooks/HookBridge'
import {
  HookGuideCommands,
  type HookGuideCommandsOptions,
} from '@main/adapters/hooks/HookGuideCommands'
import { VelarHookGuideRelay } from '@main/adapters/hooks/VelarHookGuideRelay'

const bubble: VelarHookGuideBubbleInput = { title: 'Guide', body: 'Next step' }

function fixture(t: TestContext, ready = true) {
  const bridge = new HookBridge()
  const relay = new VelarHookGuideRelay()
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
    revoke: () => {
      current = false
      bridge.reset()
      relay.clear()
    },
    destroy: () => {
      destroyed = true
      renderer.emit('destroyed')
    },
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
  f.relay.submitResult({ bubbleId: bubbleId as string, kind: 'next' })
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
})

void test('application shutdown rejects new guide work', async (t) => {
  const f = fixture(t)
  f.bridge.close()
  f.relay.dispose()
  await assert.rejects(
    f.controller.guideOp({ kind: 'guide_op', op: 'show', bubble }, f.authorization),
    /closed/
  )
  assert.equal(f.commands.length, 0)
})

void test('native send failure releases the guide bubble before reporting failure', async (t) => {
  const f = fixture(t)
  f.options.renderer.send = () => {
    throw new Error('send failed')
  }
  await assert.rejects(
    f.controller.guideOp({ kind: 'guide_op', op: 'show', bubble }, f.authorization),
    /send failed/
  )
  assert.equal(f.relay.currentBubbleId, null)
  assert.equal(f.renderer.listenerCount('destroyed'), 1)
})

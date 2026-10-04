import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test, type TestContext } from 'node:test'

import type { VelarHookSendTaskCommand } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'
import type { BrowserWindow } from 'electron'

import {
  HookSessionCommands,
  type HookSessionCommandsOptions,
} from '@main/adapters/hooks/HookSessionCommands'
import { VelarHookTaskDeliveryRegistry } from '@main/adapters/hooks/VelarHookTaskDeliveryRegistry'
import { fingerprintHookTask, parseHookCommand } from '@main/domain/rules/HooksCommands'
import { hookInteractionAnswer } from '@main/domain/rules/HooksConfirmation'
import type { SessionExecutionPort } from '@main/domain/types/ConversationTypes'

void test('invalid Hook command reports a dotted nested field path', () => {
  const result = parseHookCommand({
    kind: 'send_task',
    sessionId: 'session',
    message: 'task',
    config: { reasoningLevel: 'invalid' },
  })
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.error.message, /config\.reasoningLevel:/u)
})

function fixture(t: TestContext) {
  let current = true
  const authorization = {
    assertCurrent: () => {
      if (!current) throw new Error('revoked')
    },
  }
  const renderer = Object.assign(new EventEmitter(), { id: 1, isDestroyed: () => false })
  const window = { webContents: renderer } as unknown as BrowserWindow
  const calls: Array<{ kind: string; value: unknown }> = []
  const pending = {
    confirmationId: 'confirmation',
    cardKind: 'choice' as const,
    message: 'Pick one',
    options: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
  }
  const delivery = new VelarHookTaskDeliveryRegistry()
  t.after(() => delivery.close())
  const port: SessionExecutionPort = {
    submit: () => {
      throw new Error('unused submit')
    },
    status: async () => {
      throw new Error('unused status')
    },
    pending: async () => {
      throw new Error('unused pending')
    },
    cancel: async () => ({ aborted: false }),
    input: async (answer: unknown) => {
      calls.push({ kind: 'input', value: answer })
    },
    guidance: async (message: unknown) => {
      calls.push({ kind: 'guidance', value: message })
    },
    answer: async (requestId: string, answer: unknown) => {
      calls.push({ kind: 'answer', value: { requestId, answer } })
    },
  }
  const options: HookSessionCommandsOptions = {
    execution: {
      resolve: (id) => {
        calls.push({ kind: 'resolve', value: id })
        return port
      },
    },
    sessions: {
      resolveHookSessionSpace: async () => 'system',
      handleLoadSessionTranscript: async () => {
        throw new Error('unused transcript')
      },
      handleLoadSessionDebug: async () => {
        throw new Error('unused debug')
      },
      handleListHookSessions: async () => ({ folderCount: 0, sessionCount: 0, folders: [] }),
    },
    inspection: {
      status: async () => ({
        sessionId: 'session',
        found: true,
        executionEventCount: 0,
        lastExecutionEventAt: null,
        hasPendingConfirmation: true,
        hasPendingInput: false,
        running: false,
        pendingPrompt: false,
        cancelRequested: false,
        cancellable: false,
        queuedInputs: 0,
        backgroundJobs: 0,
        pendingConfirmation: pending,
      }),
      wait: async () => {
        throw new Error('unused wait')
      },
    },
    windows: {
      focus: async (_id, control) => {
        control.authorization.assertCurrent()
        return { window, surface: 'chat' }
      },
      send: (_window, authorization, channel, payload) => {
        authorization.assertCurrent()
        calls.push({ kind: channel, value: payload })
        if (channel === IpcChannel.Chat_HookSendTask) {
          const event = payload as {
            sessionId: string
            hookSubmission: Parameters<typeof delivery.submit>[1]
          }
          void delivery.submit(
            renderer.id,
            event.hookSubmission,
            event.sessionId,
            async (accepted) => {
              accepted(Promise.resolve())
            }
          )
        }
      },
    },
    guides: { requestApproval: async () => ({ approved: false, reason: null }) },
    peers: {
      listPeers: async () => ({ folderId: null, peers: [] }),
      sendPeerMessage: async () => {
        throw new Error('unused peer send')
      },
      spawnMember: async () => {
        throw new Error('unused peer spawn')
      },
    },
    runtime: { listEvents: () => ({ events: [], nextSequence: 1, droppedBeforeSequence: 0 }) },
    delivery,
    resolveWindow: () => window,
    abort: async () => ({ aborted: true }),
  }
  return {
    commands: new HookSessionCommands(options),
    options,
    authorization,
    calls,
    pending,
    window,
    port,
    delivery,
    revoke: () => {
      current = false
    },
  }
}

void test('hook approvals carry the answer; rejections decline with the reason', () => {
  assert.deepEqual(
    hookInteractionAnswer({
      approved: true,
      answer: { choices: ['a'], text: ' 先试试 ', values: { version: 'v2' } },
    }),
    { approved: true, text: '先试试', choices: ['a'], values: { version: 'v2' } }
  )
  assert.deepEqual(hookInteractionAnswer({ approved: true }), { approved: true })
  assert.deepEqual(hookInteractionAnswer({ approved: false, rejectionMessage: ' revise ' }), {
    declined: true,
    reason: 'revise',
  })
  assert.deepEqual(
    hookInteractionAnswer({ approved: false, rejectionMessage: '  ', answer: { choices: ['a'] } }),
    { declined: true }
  )
})

void test('stable fingerprint ignores image UI ids and object property insertion order, but tracks content', () => {
  const images: NonNullable<VelarHookSendTaskCommand['imageAttachments']> = [
    {
      kind: 'image',
      id: 'first',
      filename: 'a.png',
      mediaType: 'image/png',
      data: 'aGVsbG8=',
      size: 5,
    },
  ]
  assert.equal(
    fingerprintHookTask({ message: 'hello', config: { a: 1, b: 2 } }, images),
    fingerprintHookTask({ config: { b: 2, a: 1 }, message: 'hello' }, [
      { ...images[0]!, id: 'second' },
    ])
  )
  assert.notEqual(
    fingerprintHookTask({ message: 'hello' }, images),
    fingerprintHookTask({ message: 'changed' }, images)
  )
})

void test('send uses real admission receipt and deduplicates repeated command ids', async (t) => {
  const f = fixture(t)
  const command: VelarHookSendTaskCommand = {
    kind: 'send_task',
    id: 'task',
    sessionId: 'session',
    message: 'hello',
  }
  assert.equal((await f.commands.sendTask(command, f.authorization)).accepted, true)
  assert.equal((await f.commands.sendTask(command, f.authorization)).accepted, true)
  assert.equal(f.calls.filter((call) => call.kind === IpcChannel.Chat_HookSendTask).length, 1)
})

void test('background send preserves activation through routing, delivery and idempotent receipt', async (t) => {
  const f = fixture(t)
  const activations: Array<boolean | undefined> = []
  f.options.windows.focus = async (_id, control) => {
    control.authorization.assertCurrent()
    activations.push(control.activate)
    return { window: f.window, surface: 'chat' }
  }
  const command: VelarHookSendTaskCommand = {
    kind: 'send_task',
    id: 'background-task',
    sessionId: 'background-session',
    message: 'hello',
    activate: false,
  }
  assert.equal((await f.commands.sendTask(command, f.authorization)).windowFocused, false)
  assert.equal((await f.commands.sendTask(command, f.authorization)).windowFocused, false)
  const events = f.calls.filter((call) => call.kind === IpcChannel.Chat_HookSendTask)
  assert.equal(events.length, 1)
  assert.equal((events[0]?.value as { activate: boolean }).activate, false)
  assert.deepEqual(activations, [false, false])
  assert.equal(parseHookCommand({ ...command, activate: 'false' }).ok, false)
})

void test('input and guidance use the injected current execution router', async (t) => {
  const f = fixture(t)
  await f.commands.provideInput(
    { kind: 'provide_input', sessionId: 'session', answer: ' answer ' },
    f.authorization
  )
  await f.commands.provideGuidance(
    { kind: 'provide_guidance', sessionId: 'session', message: ' update ' },
    f.authorization
  )
  assert.equal(f.calls.filter((call) => call.kind === 'resolve').length, 2)
  assert.equal(f.calls.find((call) => call.kind === 'input')?.value, 'answer')
  assert.deepEqual(
    (f.calls.find((call) => call.kind === 'guidance')?.value as { textBlocks: string[] })
      .textBlocks,
    ['update']
  )
})

for (const operation of ['input', 'guidance', 'approval'] as const)
  void test(`logout during execution routing prevents ${operation} mutation`, async (t) => {
    const f = fixture(t)
    f.options.execution.resolve = () => {
      f.revoke()
      return f.port
    }
    const pending =
      operation === 'input'
        ? f.commands.provideInput(
            { kind: 'provide_input', sessionId: 'session', answer: 'answer' },
            f.authorization
          )
        : operation === 'guidance'
          ? f.commands.provideGuidance(
              { kind: 'provide_guidance', sessionId: 'session', message: 'hello' },
              f.authorization
            )
          : f.commands.resolveConfirmation(
              {
                kind: 'resolve_confirmation',
                sessionId: 'session',
                confirmationId: 'confirmation',
                approved: true,
              },
              f.authorization
            )
    await assert.rejects(pending, /revoked/)
    assert.equal(f.calls.length, 0)
  })

void test('confirmation answer goes straight to the current execution, with no renderer event', async (t) => {
  const f = fixture(t)
  const result = await f.commands.resolveConfirmation(
    {
      kind: 'resolve_confirmation',
      sessionId: 'session',
      confirmationId: 'confirmation',
      approved: true,
      answer: { choices: ['b'] },
    },
    f.authorization
  )
  assert.deepEqual(result, {
    resolved: true,
    approved: true,
    cardKind: 'choice',
    rejectionMessageSent: false,
  })
  assert.deepEqual(
    f.calls.map((call) => call.kind),
    ['resolve', 'answer']
  )
  assert.deepEqual(f.calls.at(-1)?.value, {
    requestId: 'confirmation',
    answer: { approved: true, choices: ['b'] },
  })
})

void test('rejection declines the card with the trimmed reason', async (t) => {
  const f = fixture(t)
  const result = await f.commands.resolveConfirmation(
    {
      kind: 'resolve_confirmation',
      sessionId: 'session',
      confirmationId: 'confirmation',
      approved: false,
      rejectionMessage: ' revise ',
    },
    f.authorization
  )
  assert.equal(result.rejectionMessageSent, true)
  assert.deepEqual(f.calls.at(-1)?.value, {
    requestId: 'confirmation',
    answer: { declined: true, reason: 'revise' },
  })
})

void test('stale confirmation identity never reaches the execution', async (t) => {
  const f = fixture(t)
  await assert.rejects(
    f.commands.resolveConfirmation(
      {
        kind: 'resolve_confirmation',
        sessionId: 'session',
        confirmationId: 'older',
        approved: true,
      },
      f.authorization
    ),
    /Confirmation changed/
  )
  assert.deepEqual(
    f.calls.map((call) => call.kind),
    ['resolve']
  )
})

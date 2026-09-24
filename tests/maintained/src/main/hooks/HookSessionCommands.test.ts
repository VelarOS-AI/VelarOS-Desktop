import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test, type TestContext } from 'node:test'
import type { UserActionCard } from '@velaros-ai/agent/protocol'
import type { BrowserWindow } from 'electron'
import { IpcChannel } from '@velaros/ipc'
import type { VelarHookSendTaskCommand } from '@velaros/ipc'
import {
  HookSessionCommands,
  type HookSessionCommandsOptions,
} from '@main/platform/adapters/hooks/HookSessionCommands'
import { VelarHookTaskDeliveryRegistry } from '@main/platform/adapters/hooks/VelarHookTaskDeliveryRegistry'
import type { SessionExecutionPort } from '@main/platform/domain/types/ConversationTypes'
import {
  resolveHookCardResults,
  selectHeadlessCardAction,
} from '@main/platform/domain/rules/HooksConfirmation'
import { fingerprintHookTask, parseHookCommand } from '@main/platform/domain/rules/HooksCommands'

test('invalid Hook command reports a dotted nested field path', () => {
  const result = parseHookCommand(
    {
      kind: 'send_task',
      sessionId: 'session',
      message: 'task',
      config: { reasoningLevel: 'invalid' },
    },
    { engineIds: [], spaces: [] }
  )
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.error.message, /config\.reasoningLevel:/u)
})

function fixture(t: TestContext) {
  let current = true
  let available = true
  const authorization = {
    assertCurrent: () => {
      if (!current) throw new Error('revoked')
    },
  }
  const renderer = Object.assign(new EventEmitter(), { id: 1, isDestroyed: () => false })
  const window = { webContents: renderer } as unknown as BrowserWindow
  const calls: Array<{ kind: string; value: unknown }> = []
  const cards: UserActionCard[] = [
    {
      id: 'card',
      title: 'Confirm',
      description: '',
      tone: 'info',
      icon: 'check',
      createdAt: 1,
      blocking: true,
      actions: [
        { kind: 'acknowledge', label: 'approve' },
        { kind: 'reject', label: 'reject' },
      ],
    },
  ]
  const delivery = new VelarHookTaskDeliveryRegistry()
  t.after(() => delivery.close())
  const port: SessionExecutionPort = {
    kind: 'agent',
    capabilities: { guidance: true, contextGovernance: true },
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
    approve: async (value: unknown) => {
      calls.push({ kind: 'approve', value })
    },
  }
  const options: HookSessionCommandsOptions = {
    execution: {
      resolve: async (id) => {
        calls.push({ kind: 'resolve', value: id })
        return port
      },
    },
    sessions: {
      resolveHookSessionSpace: async () => 'browser',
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
        pendingConfirmation: {
          confirmationId: 'confirmation',
          message: 'Confirm',
          userActionCards: cards,
        },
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
    spaceRuntimeGateProbes: {
      isAgentModActive: () => available,
      isAdvancedRuntimeFlagEnabled: () => available,
    },
    resolveWindow: () => window,
    abort: async () => ({ aborted: true, engine: false }),
  }
  return {
    commands: new HookSessionCommands(options),
    options,
    authorization,
    calls,
    cards,
    window,
    port,
    delivery,
    revoke: () => {
      current = false
    },
    disable: () => {
      available = false
    },
  }
}

const card = (id: string, kinds: string[], blocking = true) => ({
  id,
  blocking,
  actions: kinds.map((kind) => ({ kind })),
})

test('derived card actions follow actual direction and never invent input payloads', () => {
  assert.deepEqual(selectHeadlessCardAction(['submit_form'], true), {
    actionKind: null,
    gapReason: 'requires_payload',
  })
  assert.deepEqual(selectHeadlessCardAction(['acknowledge'], false), {
    actionKind: null,
    gapReason: 'no_matching_action',
  })
  const result = resolveHookCardResults(
    undefined,
    [
      card('enable', ['enable_prompt_features']),
      card('input', ['submit_input']),
      card('notice', ['acknowledge'], false),
    ],
    true
  )
  assert.deepEqual(result.results, [
    { cardId: 'enable', actionKind: 'enable_prompt_features', approved: true },
  ])
  assert.deepEqual(result.uncovered, [{ cardId: 'input', reason: 'requires_payload' }])
})

test('explicit mixed card decisions retain payloads and per-card direction', () => {
  const result = resolveHookCardResults(
    [
      { cardId: 'a', approved: false, message: ' fix this ' },
      { cardId: 'b', approved: true, actionKind: 'submit_form', values: { answer: 'yes' } },
    ],
    [card('a', ['acknowledge', 'reject']), card('b', ['submit_form'])],
    true
  )
  assert.equal(result.source, 'explicit')
  assert.deepEqual(
    result.results.map(({ cardId, actionKind, approved, message, values }) => ({
      cardId,
      actionKind,
      approved,
      message,
      values,
    })),
    [
      {
        cardId: 'a',
        actionKind: 'reject',
        approved: false,
        message: 'fix this',
        values: undefined,
      },
      {
        cardId: 'b',
        actionKind: 'submit_form',
        approved: true,
        message: undefined,
        values: { answer: 'yes' },
      },
    ]
  )
})

for (const entry of [
  { cardId: 'missing', actionKind: 'acknowledge', approved: true },
  { cardId: 'notice', actionKind: 'acknowledge', approved: true },
  { cardId: 'a', actionKind: 'enable_prompt_features', approved: true },
  { cardId: 'a', actionKind: 'timeout', approved: true },
  { cardId: 'a', actionKind: 'skip', approved: true },
])
  test(`explicit confirmation rejects ${entry.cardId}/${entry.actionKind}`, () => {
    assert.throws(
      () =>
        resolveHookCardResults(
          [entry],
          [card('a', ['acknowledge']), card('notice', ['acknowledge'], false)],
          true
        ),
      { code: 'VALIDATION' }
    )
  })

test('duplicate explicit decisions cannot settle the same card twice', () => {
  const result = { cardId: 'a', approved: true }
  assert.throws(
    () => resolveHookCardResults([result, result], [card('a', ['acknowledge'])], true),
    /duplicated/
  )
})

test('stable fingerprint ignores image UI ids and object property insertion order, but tracks content', () => {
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

test('send uses real admission receipt and deduplicates repeated command ids', async (t) => {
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

test('a space disabled while focusing cannot receive a task after the old gate passed', async (t) => {
  const f = fixture(t)
  f.options.windows.focus = async () => {
    f.disable()
    return { window: f.window, surface: 'chat' }
  }
  await assert.rejects(
    f.commands.sendTask(
      { kind: 'send_task', sessionId: 'session', message: 'hello' },
      f.authorization
    ),
    /SPACE_UNAVAILABLE/
  )
  assert.equal(f.calls.length, 0)
})

test('input and guidance use the injected current execution router', async (t) => {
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
  test(`logout during execution routing prevents ${operation} mutation`, async (t) => {
    const f = fixture(t)
    f.options.execution.resolve = async () => {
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

test('confirmation rechecks current cards after window readiness and rejects unavailable actions before resuming renderer', async (t) => {
  const f = fixture(t)
  f.options.windows.focus = async () => {
    f.cards[0]!.actions = [{ kind: 'reject', label: 'reject' }]
    return { window: f.window, surface: 'chat' }
  }
  await assert.rejects(
    f.commands.resolveConfirmation(
      {
        kind: 'resolve_confirmation',
        sessionId: 'session',
        confirmationId: 'confirmation',
        approved: true,
        cardResults: [{ cardId: 'card', approved: true, actionKind: 'acknowledge' }],
      },
      f.authorization
    ),
    /not available/
  )
  assert.deepEqual(
    f.calls.map((call) => call.kind),
    ['resolve']
  )
})

test('confirmation id and resolved card result are delivered through current execution approval', async (t) => {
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
  assert.equal(result.cardResultCount, 1)
  assert.deepEqual(
    f.calls.map((call) => call.kind),
    ['resolve', IpcChannel.Chat_HookResolveConfirmation, 'approve']
  )
  assert.deepEqual(f.calls.at(-1)?.value, {
    confirmationId: 'confirmation',
    approved: false,
    rejectionMessage: 'revise',
    userActionCardResults: [{ cardId: 'card', actionKind: 'reject', approved: false }],
  })
})

test('stale confirmation identity cannot resume the renderer or execution', async (t) => {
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

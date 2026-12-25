// 用途：隔离 Electron 并贯通同伴投递、Chat IPC 与真实 ConversationRuntime 的取消准入。
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { mock } from 'bun:test'

const handlers = new Map()
const ipcMain = new EventEmitter()
ipcMain.handle = (channel, handler) => {
  assert.equal(handlers.has(channel), false)
  handlers.set(channel, handler)
}
ipcMain.removeHandler = (channel) => handlers.delete(channel)
let window
mock.module('electron', () => ({
  ipcMain,
  app: { getVersion: () => 'test' },
  BrowserWindow: {
    fromWebContents: (sender) => sender === window?.webContents ? window : null,
    getAllWindows: () => window ? [window] : [],
  },
}))
const repository = resolve(import.meta.dirname, '../../../../../..')
const source = (path) => resolve(repository, 'src', path)
const { AppError } = await import('@velaros-ai/velaros/core/error')
const { IpcChannel } = await import(resolve(repository, 'packages/ipc/src/channels.ts'))
const { HookBridge } = await import(source('main/adapters/hooks/HookBridge.ts'))
const { VelarHookTaskDeliveryRegistry } = await import(source('main/adapters/hooks/VelarHookTaskDeliveryRegistry.ts'))
const { createPeerTaskDelivery } = await import(source('main/adapters/hooks/PeerTaskDelivery.ts'))
const { ChatIpc } = await import(source('main/adapters/ipc/ChatIpc.ts'))
const { ChatService } = await import(source('main/application/services/ChatService.ts'))
const { createConversationRuntime } = await import(source('main/application/runtime/ConversationRuntime.ts'))
const { ConversationFixturePerson, createConversationFixtureIdentity } = await import(resolve(repository, 'tests/fixtures/conversationPerson.ts'))

function waitForAbort(signal) {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    if (signal.aborted) reject(signal.reason)
  })
}

const configuration = {
  provider: 'openai',
  model: { id: 'test', limits: { contextTokens: 8192, inputTokens: 4096 } },
  confirmationMode: 'standard-open',
}
const task = {
  sessionId: 'target', folderId: 'folder', messageId: 'peer-input', message: 'continue',
  peerOrigin: { sessionId: 'source', title: null, folderId: 'folder' }, activate: false,
}
const message = { messageId: 'input', role: 'user', textBlocks: ['work'], toolCalls: [] }
const request = { sessionId: 'target', personId: ConversationFixturePerson.id, message }

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-conversation-cancellation-'))
  const workspace = join(directory, 'workspace')
  await mkdir(workspace)
  const shellRoot = await realpath(workspace)
  const bridge = new HookBridge()
  const delivery = new VelarHookTaskDeliveryRegistry()
  const webContents = Object.assign(new EventEmitter(), { id: 7, isDestroyed: () => false })
  window = { webContents, isDestroyed: () => false }
  const targetWindow = window
  const sent = []
  const state = { authenticated: true, submits: 0, steers: 0, answers: 0, closed: 0, runSignal: null }
  const pending = [{ id: 'question', runId: 'run', kind: 'input', message: 'what next?' }]
  let inspect = async () => ({ pending })
  let steer = async () => { state.steers++ }
  let configure = async () => configuration
  let submit = async function *(input, signal) {
      state.submits++
      yield { type: 'input', source: 'submit', runId: 'run', ref: { sessionId: 'target', id: input.inputId }, text: input.text }
      await waitForAbort(signal)
  }
  const session = {
    id: 'target',
    submit: (input, signal) => submit(input, signal),
    inspect: () => inspect(),
    steer: (input) => steer(input),
    answer: async () => { state.answers++; pending.length = 0 },
    cancel: () => {},
    getGoal: async () => null,
    workCheckpoint: async () => null,
  }
  const handle = {
    session,
    traceBranches: async () => [],
    trace: async () => ({ turns: [], branches: [], nextAfter: null }),
    close: async () => { state.closed++ },
  }
  let open = async () => handle
  const runtime = createConversationRuntime({
    ...createConversationFixtureIdentity(),
    dataDir: join(directory, 'context'),
    shellRoot: () => shellRoot,
    nodeExecutable: process.execPath,
    configure: (request, signal) => configure(request, signal),
    open: (options) => { state.runSignal = options.signal; return open(options) },
    stream: () => ({ flush: async () => {}, handleEvent: () => {}, handleExecutionState: () => {} }),
  })
  const account = { assertCurrent: () => { if (!state.authenticated) throw new AppError('AUTH', 'account changed') } }
  const renderer = { send: (_sender, channel, payload) => sent.push([channel, payload]) }
  const dependencies = { resolveWindow: () => targetWindow, bridge, delivery, renderer, execution: runtime, createLease: () => account }
  const chatService = new ChatService({
    assertSessionWritable() {},
    conversationRuntime: runtime,
    streamRecovery: {},
    sendStreamEvent: () => {},
  })
  const ipc = new ChatIpc(chatService, bridge, delivery)
  const release = ipc.register()
  const frame = { url: 'file:///desktop/index.html' }
  frame.top = frame
  const event = { sender: webContents, senderFrame: frame }
  const submissions = []
  return {
    bridge, delivery, sent, state, runtime, dependencies, webContents, submissions, pending,
    setInspect: (callback) => { inspect = callback },
    setSteer: (callback) => { steer = callback },
    setConfigure: (callback) => { configure = callback },
    setOpen: (callback) => { open = callback },
    setSubmit: (callback) => { submit = callback },
    start: async () => { await runtime.resolve('target').submit(request).accepted },
    routeTasks: () => {
      renderer.send = (_sender, channel, payload) => {
        sent.push([channel, payload])
        if (channel !== IpcChannel.Chat_HookSendTask || payload.queued) return
        const submission = handlers.get(IpcChannel.Chat_Send)(event, {
          ...request,
          message: { ...message, messageId: payload.messageId, textBlocks: [payload.message] },
          hookSubmission: payload.hookSubmission,
        })
        // IPC 返回的拒绝由断言读取；同时立即观察，避免测试先等待取消时产生未处理拒绝。
        void Promise.allSettled([submission])
        submissions.push(submission)
      }
    },
    close: async () => {
      release()
      await runtime.close()
      await rm(directory, { recursive: true, force: true })
      await delivery.close()
      bridge.close()
      assert.equal(webContents.eventNames().length, 0)
      assert.equal(handlers.size, 0)
    },
  }
}

{
  const f = await fixture()
  try {
    const controller = new AbortController()
    const delivering = createPeerTaskDelivery(f.dependencies)(task, controller.signal)
    const rejected = assert.rejects(delivering, { code: 'CANCELLED' })
    controller.abort(new AppError('CANCELLED', 'source stopped'))
    await rejected
    assert.equal(f.webContents.eventNames().length, 0)
    assert.deepEqual(f.sent, [])
    f.bridge.markReady(f.webContents)
    assert.deepEqual(f.sent, [])
  } finally { await f.close() }
}

{
  const f = await fixture()
  try {
    f.bridge.markReady(f.webContents)
    const controller = new AbortController()
    const delivering = createPeerTaskDelivery(f.dependencies)(task, controller.signal)
    await Promise.resolve()
    const submission = f.sent[0][1].hookSubmission
    const rejected = assert.rejects(delivering, { code: 'CANCELLED' })
    controller.abort(new AppError('CANCELLED', 'source stopped'))
    await rejected
    assert.throws(() => f.delivery.submit(7, submission, 'target', async () => assert.fail('stale input')), { code: 'CONFLICT' })
    assert.equal(f.state.submits, 0)
  } finally { await f.close() }
}

for (const stage of ['configure', 'open']) {
  const f = await fixture()
  try {
    f.bridge.markReady(f.webContents)
    f.routeTasks()
    const entered = Promise.withResolvers()
    let admissionSignal
    if (stage === 'configure') f.setConfigure(async (_request, signal) => {
      admissionSignal = signal
      entered.resolve()
      return waitForAbort(signal)
    })
    else f.setOpen(async ({ signal }) => {
      admissionSignal = signal
      entered.resolve()
      return waitForAbort(signal)
    })
    const controller = new AbortController()
    const delivering = createPeerTaskDelivery(f.dependencies)(task, controller.signal)
    const rejected = assert.rejects(delivering, { code: 'CANCELLED' })
    await entered.promise
    controller.abort(new AppError('CANCELLED', 'source stopped'))
    await rejected
    await assert.rejects(f.submissions[0], { code: 'CANCELLED' })
    assert.equal(admissionSignal.aborted, true)
    assert.equal(f.state.submits, 0)
    assert.equal(f.runtime.isRunning('target'), false)
  } finally { await f.close() }
}

{
  const f = await fixture()
  try {
    f.bridge.markReady(f.webContents)
    f.routeTasks()
    const entered = Promise.withResolvers()
    f.setSubmit(async function *(_input, signal) {
      entered.resolve()
      await waitForAbort(signal)
      yield assert.fail('cancelled input must not be accepted')
    })
    const controller = new AbortController()
    const delivering = createPeerTaskDelivery(f.dependencies)(task, controller.signal)
    const rejected = assert.rejects(delivering, { code: 'CANCELLED' })
    await entered.promise
    controller.abort(new AppError('CANCELLED', 'source stopped before input'))
    await rejected
    await assert.rejects(f.submissions[0], { code: 'CANCELLED' })
    assert.equal(f.state.runSignal.aborted, true)
    assert.equal(f.runtime.isRunning('target'), false)
  } finally { await f.close() }
}

{
  const f = await fixture()
  try {
    f.bridge.markReady(f.webContents)
    f.routeTasks()
    const entered = Promise.withResolvers()
    const configured = Promise.withResolvers()
    f.setConfigure(async () => { entered.resolve(); await configured.promise; return configuration })
    const delivering = createPeerTaskDelivery(f.dependencies)(task, new AbortController().signal)
    const rejected = assert.rejects(delivering, { code: 'AUTH' })
    await entered.promise
    f.state.authenticated = false
    configured.resolve()
    await rejected
    await assert.rejects(f.submissions[0], { code: 'AUTH' })
    assert.equal(f.state.submits, 0)
  } finally { await f.close() }
}

{
  const f = await fixture()
  try {
    f.bridge.markReady(f.webContents)
    f.routeTasks()
    const controller = new AbortController()
    await createPeerTaskDelivery(f.dependencies)(task, controller.signal)
    await f.submissions[0]
    controller.abort(new AppError('CANCELLED', 'source stopped'))
    assert.equal(f.state.submits, 1)
    assert.equal(f.state.runSignal.aborted, false)
    assert.equal(f.runtime.isRunning('target'), true)
  } finally { await f.close() }
}

{
  const f = await fixture()
  try {
    f.bridge.markReady(f.webContents)
    f.routeTasks()
    const controller = new AbortController()
    f.setSubmit(async function *(input) {
      // Platform 已决定接纳，但宿主尚未消费这一帧时来源取消。
      f.state.submits++
      controller.abort(new AppError('CANCELLED', 'source stopped as input was accepted'))
      yield { type: 'input', source: 'submit', runId: 'run', ref: { sessionId: 'target', id: input.inputId }, text: input.text }
    })
    await createPeerTaskDelivery(f.dependencies)(task, controller.signal)
    await f.submissions[0]
    assert.equal(f.state.submits, 1)
  } finally { await f.close() }
}

{
  const f = await fixture()
  try {
    f.bridge.markReady(f.webContents)
    await f.start()
    const entered = Promise.withResolvers()
    const inspected = Promise.withResolvers()
    f.setInspect(async () => { entered.resolve(); await inspected.promise; return { pending: [] } })
    const controller = new AbortController()
    // 只有用户引导会检查未决交互。取消发生在读取之后、投递之前。
    const guiding = f.runtime.resolve('target').guidance(message, undefined, controller.signal)
    const rejected = assert.rejects(guiding, { code: 'CANCELLED' })
    await entered.promise
    controller.abort(new AppError('CANCELLED', 'source stopped'))
    inspected.resolve()
    await rejected
    assert.equal(f.state.steers, 0)
    assert.deepEqual(f.sent, [])
  } finally { await f.close() }
}

for (const revokeAccount of [false, true]) {
  const f = await fixture()
  try {
    f.bridge.markReady(f.webContents)
    await f.start()
    const controller = new AbortController()
    f.setSteer(async () => {
      f.state.steers++
      controller.abort(new AppError('CANCELLED', 'source stopped after steer'))
      if (revokeAccount) f.state.authenticated = false
    })
    const guiding = createPeerTaskDelivery({ ...f.dependencies, guide: true })(task, controller.signal)
    if (revokeAccount) await assert.rejects(guiding, { code: 'AUTH' })
    else await guiding
    assert.equal(f.state.steers, 1)
    // 同伴消息只能追加引导，不能替用户作答。
    assert.equal(f.state.answers, 0)
    assert.deepEqual(f.pending.map(item => item.id), ['question'])
    assert.equal(f.sent.length, revokeAccount ? 0 : 1)
    if (!revokeAccount) assert.equal(f.sent[0][0], IpcChannel.Chat_HookProvideGuidance)
  } finally { await f.close() }
}

process.stdout.write('Conversation cancellation verified\n')

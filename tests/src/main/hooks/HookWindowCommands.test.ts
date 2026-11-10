import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { IpcChannel } from '@velaros/ipc'
import type { BrowserWindow } from 'electron'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createMemoryTransport } from '@velaros-ai/velaros/core/logger'

import { HookBridge } from '@main/adapters/hooks/HookBridge'
import { HookCaptureStore } from '@main/adapters/hooks/HookCaptureStore'
import {
  HookWindowCommands,
  type HookWindowCommandsOptions,
} from '@main/adapters/hooks/HookWindowCommands'
import { VelarHookCommandGateway } from '@main/adapters/hooks/VelarHookCommandGateway'
import { VelarHookRuntime } from '@main/adapters/hooks/VelarHookRuntime'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function fixture(overrides: Partial<HookWindowCommandsOptions> = {}) {
  const bridge = new HookBridge()
  let current = true
  let destroyed = false
  let visible = false
  let minimized = true
  let captures = 0
  let writes = 0
  const actions: string[] = []
  const events: Array<{ channel: string; payload: unknown }> = []
  const removed: string[] = []
  const captureResult = {
    toPNG: () => new Uint8Array([1, 2, 3]),
    getSize: () => ({ width: 32, height: 24 }),
  }
  const sender = Object.assign(new EventEmitter(), {
    id: 1,
    isDestroyed: () => destroyed,
    capturePage: async () => {
      captures++
      return captureResult
    },
  })
  const window = {
    webContents: sender,
    isDestroyed: () => destroyed,
    isVisible: () => visible,
    isMinimized: () => minimized,
    restore: () => {
      actions.push('restore')
      minimized = false
    },
    show: () => {
      actions.push('show')
      visible = true
    },
    focus: () => {
      actions.push('focus')
    },
  } as unknown as BrowserWindow
  const authorization = {
    assertCurrent: () => {
      if (!current) throw new Error('lease revoked')
    },
  }
  const options: HookWindowCommandsOptions = {
    bridge,
    renderer: {
      send: (_sender, channel, payload) => {
        events.push({ channel, payload })
        if (channel === IpcChannel.Chat_HookBridgePing)
          bridge.resolvePong(sender.id, (payload as { nonce: string }).nonce)
      },
    },
    captures: {
      write: async () => {
        writes++
        return '/captures/result.png'
      },
      remove: async (path) => {
        removed.push(path)
      },
    },
    resolveWindow: () => window,
    controlPlaneAccess: () => true,
    ...overrides,
  }
  return {
    controller: new HookWindowCommands(options),
    options,
    bridge,
    sender,
    window,
    authorization,
    actions,
    events,
    removed,
    captureCount: () => captures,
    writeCount: () => writes,
    revoke: () => {
      current = false
      bridge.reset()
    },
    destroy: () => {
      destroyed = true
      sender.emit('destroyed')
    },
  }
}

void test('cold focus waits for readiness before restoring, showing and selecting the session', async () => {
  const f = fixture()
  const pending = f.controller.focusSession(
    { kind: 'focus_session', sessionId: ' session ' },
    f.authorization
  )
  assert.deepEqual(f.actions, [])
  f.bridge.markReady(f.sender)
  assert.deepEqual(await pending, { focused: true, surface: 'chat' })
  assert.deepEqual(f.actions, ['restore', 'show', 'focus'])
  assert.deepEqual(f.events, [
    { channel: IpcChannel.Chat_HookFocusSession, payload: { sessionId: 'session' } },
  ])
  f.bridge.close()
})

void test('background delivery waits for readiness and preserves the window and selected session', async () => {
  const f = fixture()
  const pending = f.controller.focus('background', {
    authorization: f.authorization,
    waitBridgeReady: true,
    activate: false,
  })
  assert.deepEqual(f.actions, [])
  f.bridge.markReady(f.sender)
  assert.deepEqual(await pending, { window: f.window, surface: 'chat' })
  assert.deepEqual(f.actions, [])
  assert.deepEqual(f.events, [])
  f.bridge.close()
})

void test('revoked background delivery cannot reuse the old renderer', async () => {
  const f = fixture()
  const pending = f.controller.focus('background', {
    authorization: f.authorization,
    waitBridgeReady: true,
    activate: false,
  })
  f.revoke()
  await assert.rejects(pending, /lease revoked/)
  assert.deepEqual(f.actions, [])
  assert.deepEqual(f.events, [])
  f.bridge.close()
})

void test('logout during readiness wait cannot focus or send to the old window', async () => {
  const f = fixture()
  const pending = f.controller.focusSession(
    { kind: 'focus_session', sessionId: 'session' },
    f.authorization
  )
  f.revoke()
  await assert.rejects(pending, /lease revoked/)
  assert.deepEqual(f.actions, [])
  assert.deepEqual(f.events, [])
  assert.equal(f.sender.listenerCount('destroyed'), 0)
  f.bridge.close()
})

void test('destroyed window during readiness wait is not used after the bridge returns', async () => {
  const f = fixture()
  const pending = f.controller.focusSession(
    { kind: 'focus_session', sessionId: 'session' },
    f.authorization
  )
  f.destroy()
  await assert.rejects(pending, /destroyed/)
  assert.deepEqual(f.actions, [])
  f.bridge.close()
})

void test('missing window fails focus and reports bridge probe unavailable', async () => {
  const f = fixture({ resolveWindow: () => null })
  await assert.rejects(
    f.controller.focusSession({ kind: 'focus_session', sessionId: 'session' }, f.authorization),
    /No Velar window/
  )
  assert.deepEqual(await f.controller.bridgePing({ kind: 'bridge_ping' }, f.authorization), {
    alive: false,
    reason: 'no_window',
  })
  f.bridge.close()
})

void test('bridge probe registers before synchronous pong and leaves window visibility alone', async () => {
  const f = fixture()
  const result = await f.controller.bridgePing(
    { kind: 'bridge_ping', timeoutMs: 1 },
    f.authorization
  )
  assert.equal(result.alive, true)
  assert.equal(result.timeoutMs, 500)
  assert.deepEqual(f.actions, [])
  assert.equal(f.sender.listenerCount('destroyed'), 0)
  f.bridge.close()
})

void test('failed native send releases bridge waiters', async () => {
  const f = fixture({
    renderer: {
      send: () => {
        throw new Error('native send failed')
      },
    },
  })
  await assert.rejects(
    f.controller.bridgePing({ kind: 'bridge_ping' }, f.authorization),
    /native send failed/
  )
  assert.equal(f.sender.listenerCount('destroyed'), 0)
  f.bridge.close()
})

void test('capture without session keeps the current page and hidden window state', async () => {
  const f = fixture()
  const result = await f.controller.captureWindow({ kind: 'capture_window' }, f.authorization)
  assert.equal(result.captured, true)
  assert.equal(result.focusedSession, null)
  assert.equal(result.width, 32)
  assert.equal(result.height, 24)
  assert.equal(f.captureCount(), 1)
  assert.equal(f.writeCount(), 1)
  assert.deepEqual(f.actions, [])
  assert.equal(
    f.events.some((event) => event.channel === IpcChannel.Chat_HookFocusSession),
    false
  )
  f.bridge.close()
})

void test('session capture waits for readiness and selects session before requesting the frame', async () => {
  const f = fixture()
  const pending = f.controller.captureWindow(
    { kind: 'capture_window', sessionId: 'target' },
    f.authorization
  )
  assert.equal(f.events.length, 0)
  assert.equal(f.captureCount(), 0)
  f.bridge.markReady(f.sender)
  assert.equal((await pending).focusedSession, 'target')
  assert.deepEqual(
    f.events.map((event) => event.channel),
    [IpcChannel.Chat_HookFocusSession, IpcChannel.Chat_HookBridgePing]
  )
  f.bridge.close()
})

void test('logout during frame barrier never starts native capture', async () => {
  const f = fixture({ renderer: { send: () => {} } })
  const pending = f.controller.captureWindow({ kind: 'capture_window' }, f.authorization)
  f.revoke()
  await assert.rejects(pending, /lease revoked/)
  assert.equal(f.captureCount(), 0)
  assert.equal(f.writeCount(), 0)
  f.bridge.close()
})

void test('application shutdown ends a frame barrier even when its local lease remains valid', async () => {
  const f = fixture({ renderer: { send: () => {} } })
  const pending = f.controller.captureWindow({ kind: 'capture_window' }, f.authorization)
  f.bridge.close()
  await assert.rejects(pending, /closed/)
  assert.equal(f.captureCount(), 0)
  assert.equal(f.writeCount(), 0)
  assert.equal(f.sender.listenerCount('destroyed'), 0)
})

void test('window destruction during frame barrier never starts native capture', async () => {
  const f = fixture({ renderer: { send: () => {} } })
  const pending = f.controller.captureWindow({ kind: 'capture_window' }, f.authorization)
  f.destroy()
  await assert.rejects(pending, /destroyed/)
  assert.equal(f.captureCount(), 0)
  f.bridge.close()
})

void test('logout while capturePage is pending cannot write the returned image', async () => {
  const f = fixture()
  const entered = deferred<void>()
  const image = deferred<Awaited<ReturnType<typeof f.sender.capturePage>>>()
  f.sender.capturePage = async () => {
    entered.resolve()
    return image.promise
  }
  const pending = f.controller.captureWindow({ kind: 'capture_window' }, f.authorization)
  await entered.promise
  f.revoke()
  image.resolve({ toPNG: () => new Uint8Array([3]), getSize: () => ({ width: 1, height: 1 }) })
  await assert.rejects(pending, /lease revoked/)
  assert.equal(f.writeCount(), 0)
  f.bridge.close()
})

void test('logout during artifact publication removes only that command artifact', async () => {
  const entered = deferred<void>()
  const written = deferred<string>()
  const removed: string[] = []
  const f = fixture({
    captures: {
      write: async () => {
        entered.resolve()
        return written.promise
      },
      remove: async (path) => {
        removed.push(path)
      },
    },
  })
  const pending = f.controller.captureWindow({ kind: 'capture_window' }, f.authorization)
  await entered.promise
  f.revoke()
  written.resolve('/captures/owned.png')
  await assert.rejects(pending, /lease revoked/)
  assert.deepEqual(removed, ['/captures/owned.png'])
  f.bridge.close()
})

void test('capture cleanup failure preserves the original AUTH through the gateway and logs its path', async (t) => {
  const entered = deferred<void>()
  const written = deferred<string>()
  const ownedPath = '/captures/revoked-command.png'
  const cleanupError = Object.assign(new Error('capture removal denied'), { code: 'EACCES' })
  const original = new AppError('AUTH', 'capture account revoked', new Error('account changed'), {
    revision: 2,
  })
  let revoked = false
  const authorization = {
    assertCurrent: () => {
      if (revoked) throw original
    },
  }
  const removed: string[] = []
  const f = fixture({
    captures: {
      write: async () => {
        entered.resolve()
        return written.promise
      },
      remove: async (path) => {
        removed.push(path)
        throw cleanupError
      },
    },
  })
  const logs = createMemoryTransport({
    id: 'hook-capture-cleanup-error',
    accepts: (record) => record.scope === 'HookWindowCommands',
  })
  Log.addTransport(logs)
  t.after(() => {
    Log.removeTransport(logs.id)
    f.bridge.close()
  })
  const runtime = new VelarHookRuntime()
  const unexpected = async (): Promise<never> => assert.fail('Only capture_window is expected')
  const gateway = new VelarHookCommandGateway({
    runtime,
    sessionAccess: { createLease: () => authorization },
    policy: { spaces: [] },
    adapters: {
      sendTask: unexpected,
      abortSession: unexpected,
      provideGuidance: unexpected,
      provideInput: unexpected,
      focusSession: unexpected,
      captureWindow: f.controller.captureWindow,
      showBrowserPreview: unexpected,
      getStatus: unexpected,
      getTranscript: unexpected,
      getDebug: unexpected,
      resolveConfirmation: unexpected,
      getRuntimeStatus: unexpected,
      waitForIdle: unexpected,
      listSessions: unexpected,
      navigatePage: unexpected,
      configOp: unexpected,
      guideOp: unexpected,
      bridgePing: unexpected,
      listPeers: unexpected,
      sendPeerMessage: unexpected,
      resolveSessionId: unexpected,
    },
  })
  const pending = gateway.execute({ kind: 'capture_window' }, authorization)
  await entered.promise
  revoked = true
  written.resolve(ownedPath)
  await assert.rejects(pending, (error) => error === original)
  assert.deepEqual(removed, [ownedPath])
  const failed = runtime.listEvents().events.at(-1)
  assert.equal(failed?.kind, 'command.failed')
  assert.deepEqual(failed?.payload?.error, {
    code: 'LOGIN_REQUIRED',
    message: '请先登录 VelarOS 后再使用 Hooks。',
  })
  const record = logs.records.find(
    (entry) => entry.kind === 'message' && entry.message.includes(ownedPath)
  )
  assert.ok(record?.kind === 'message')
  assert.equal(AppError.getMessage(record.error), cleanupError.message)
})

void test('application close during artifact publication removes the unfinished capture', async () => {
  const entered = deferred<void>()
  const written = deferred<string>()
  const removed: string[] = []
  const f = fixture({
    captures: {
      write: async () => {
        entered.resolve()
        return written.promise
      },
      remove: async (path) => {
        removed.push(path)
      },
    },
  })
  const pending = f.controller.captureWindow({ kind: 'capture_window' }, f.authorization)
  await entered.promise
  f.bridge.close()
  written.resolve('/captures/unfinished.png')
  await assert.rejects(pending, /closed/)
  assert.deepEqual(removed, ['/captures/unfinished.png'])
})

void test('navigation checks current product access before native navigation', async () => {
  let navigations = 0
  const f = fixture({
    controlPlaneAccess: () => false,
    focusPage: async () => {
      navigations++
    },
  })
  await assert.rejects(
    f.controller.navigatePage({ kind: 'navigate_page', page: 'chat' }, f.authorization),
    /FEATURE_GATED/
  )
  f.options.controlPlaneAccess = () => true
  assert.equal(navigations, 0)
  f.bridge.close()
})

void test('navigation uses current settings deep link and frame barrier without changing session', async () => {
  const routes: string[] = []
  const f = fixture({
    focusPage: async (route) => {
      routes.push(route)
    },
  })
  const result = await f.controller.navigatePage(
    { kind: 'navigate_page', page: 'settings', settingsTab: 'model', settingsFocus: 'provider' },
    f.authorization
  )
  assert.equal(result.navigated, true)
  assert.equal(result.settingsTab, 'model')
  assert.equal(result.route, routes[0])
  assert.match(routes[0]!, /settings/)
  assert.deepEqual(f.actions, [])
  assert.deepEqual(
    f.events.map((event) => event.channel),
    [IpcChannel.Chat_HookBridgePing]
  )
  f.bridge.close()
})

void test('logout while navigation is pending prevents follow-up frame work', async () => {
  const navigated = deferred<void>()
  const f = fixture({ focusPage: () => navigated.promise })
  const pending = f.controller.navigatePage(
    { kind: 'navigate_page', page: 'archive' },
    f.authorization
  )
  f.revoke()
  navigated.resolve()
  await assert.rejects(pending, /lease revoked/)
  assert.deepEqual(f.events, [])
  f.bridge.close()
})

void test('concurrent screenshot writes own unique complete files and snapshot their buffers', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hook-capture-'))
  try {
    const store = new HookCaptureStore(directory)
    const png = new Uint8Array([1, 2, 3])
    const paths = Array.from({ length: 12 }, () =>
      store.write({ sessionId: '../../same/session', png })
    )
    png.fill(9)
    const results = await Promise.all(paths)
    assert.equal(new Set(results).size, 12)
    for (const path of results) {
      assert.equal(dirname(path), directory)
      assert.deepEqual(new Uint8Array(await readFile(path)), new Uint8Array([1, 2, 3]))
      if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600)
    }
    assert.equal((await readdir(directory)).length, 12)
    await store.remove(results[0]!)
    assert.equal((await readdir(directory)).length, 11)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

void test('capture output directory override creates parents and write failures do not publish a PNG', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hook-capture-'))
  try {
    const store = new HookCaptureStore(directory)
    const outputDir = join(directory, 'nested', 'captures')
    const path = await store.write({
      outputDir,
      sessionId: 's'.repeat(400),
      png: new Uint8Array([7]),
    })
    assert.equal(dirname(path), outputDir)
    const blocker = join(directory, 'file')
    await writeFile(blocker, 'occupied')
    await assert.rejects(
      store.write({
        outputDir: join(blocker, 'captures'),
        sessionId: 'session',
        png: new Uint8Array([7]),
      })
    )
    assert.deepEqual(await readdir(directory), ['file', 'nested'])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

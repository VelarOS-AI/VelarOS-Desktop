import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

test('fast dev preload runs with only the Electron sandbox require', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-preload-bundle-'))
  try {
    execFileSync(
      process.execPath,
      ['scripts/dev/devFast.mjs', '--build-only', '--outDir', directory],
      {
        stdio: 'pipe',
        timeout: 30000,
      }
    )
    const source = await readFile(join(directory, 'preload/index.js'), 'utf8')
    const exposed = new Map()
    const subscriptions = new Map()
    const calls = []
    const reply = { ok: true, data: 'reply' }
    const ipcRenderer = {
      async invoke(channel, ...args) {
        calls.push(['invoke', channel, ...args])
        return reply
      },
      send(channel, ...args) {
        calls.push(['send', channel, ...args])
      },
      sendSync(channel, ...args) {
        calls.push(['sendSync', channel, ...args])
        return reply
      },
      on(channel, listener) {
        const listeners = subscriptions.get(channel) ?? new Set()
        listeners.add(listener)
        subscriptions.set(channel, listeners)
      },
      removeListener(channel, listener) {
        subscriptions.get(channel)?.delete(listener)
      },
    }
    runInNewContext(source, {
      process: { platform: 'win32' },
      require(name) {
        assert.equal(name, 'electron', `sandbox cannot require ${name}`)
        return {
          contextBridge: { exposeInMainWorld: (key, value) => exposed.set(key, value) },
          ipcRenderer,
          webUtils: { getPathForFile: (file) => file.path },
        }
      },
    })
    const bridge = exposed.get('electron').ipcRenderer
    assert.deepEqual(Object.keys(bridge).sort(), [
      'getPathForFile',
      'invoke',
      'on',
      'send',
      'sendSync',
    ])
    assert.equal(bridge.getPathForFile({ path: '/dropped/file' }), '/dropped/file')
    const request = { sessionId: 'member-1' }
    assert.equal(await bridge.invoke('chat:send', request), reply)
    bridge.send('chat:send', request)
    assert.equal(bridge.sendSync('chat:send', request), reply)
    assert.deepEqual(calls, [
      ['invoke', 'chat:send', request],
      ['send', 'chat:send', request],
      ['sendSync', 'chat:send', request],
    ])

    const received = []
    const payload = { sourceSessionId: 'member-1', event: { type: 'end' } }
    const release = bridge.on('chat:stream-event', (...args) => received.push(args))
    const otherReceived = []
    const releaseOther = bridge.on('chat:stream-event', (...args) => otherReceived.push(args))
    const electronEvent = { sender: ipcRenderer }
    for (const listener of subscriptions.get('chat:stream-event'))
      listener(electronEvent, payload, 'unrelated argument')
    assert.deepEqual(received, [[payload]], '订阅只交付产品载荷，Electron event 不能穿过窄桥')
    release()
    release()
    assert.equal(subscriptions.get('chat:stream-event').size, 1)
    for (const listener of subscriptions.get('chat:stream-event')) listener(electronEvent, payload)
    assert.deepEqual(received, [[payload]], '退订只撤销该次订阅')
    assert.deepEqual(otherReceived, [[payload], [payload]])
    releaseOther()
    assert.equal(subscriptions.get('chat:stream-event').size, 0)

    await assert.rejects(bridge.invoke('unregistered:channel'), /未知 IPC channel/u)
    assert.throws(() => bridge.send('unregistered:channel'), /未知 IPC channel/u)
    assert.throws(() => bridge.sendSync('unregistered:channel'), /未知 IPC channel/u)
    assert.throws(() => bridge.on('unregistered:channel', () => {}), /未知 IPC channel/u)
    assert.equal(calls.length, 3, '未知通道不能触达 Electron')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

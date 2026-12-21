import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test, type TestContext } from 'node:test'

import type { VelarHookSessionFolderSummary } from '@velaros/ipc'
import type { BrowserWindow } from 'electron'

import { HookBridge } from '@main/adapters/hooks/HookBridge'
import {
  type PeerCoordinationOptions,
  PeerCoordinationService,
} from '@main/adapters/hooks/PeerCoordinationService'

function fixture(t: TestContext, ready = true) {
  let active = true
  let destroyed = false
  const bridge = new HookBridge()
  const sender = Object.assign(new EventEmitter(), { id: 1, isDestroyed: () => destroyed })
  const window = { webContents: sender, isDestroyed: () => destroyed } as unknown as BrowserWindow
  const messages: Array<Record<string, unknown>> = []
  const folders: VelarHookSessionFolderSummary[] = [
    {
      folderId: 'folder',
      title: 'team',
      updatedAt: 1,
      archivedAt: null,
      members: ['self', 'peer'].map((sessionId) => ({
        sessionId,
        title: sessionId,
        messageCount: 0,
        updatedAt: 1,
      })),
    },
  ]
  const authorization = {
    assertCurrent: () => {
      if (!active) throw new Error('revoked')
    },
  }
  const options: PeerCoordinationOptions = {
    bridge,
    renderer: {
      send: (_sender, _channel, payload) => {
        messages.push(payload as Record<string, unknown>)
      },
    },
    resolveWindow: () => window,
    sessions: {
      resolveHookMemberSessionId: async (sessionId) => ({ sessionId, found: true }),
      handleListHookSessions: async () => ({
        generatedAt: 1,
        sessionCount: 2,
        sessions: [],
        folderCount: folders.length,
        folders,
      }),
    },
  }
  if (ready) bridge.markReady(sender)
  t.after(() => bridge.close())
  return {
    service: new PeerCoordinationService(options),
    options,
    authorization,
    bridge,
    sender,
    folders,
    messages,
    revoke: () => {
      active = false
      bridge.reset()
    },
    destroy: () => {
      destroyed = true
      sender.emit('destroyed')
    },
  }
}

void test('peer delivery preserves actual source identity and does not focus the window', async (t) => {
  const f = fixture(t)
  const result = await f.service.sendPeerMessage(
    { fromSessionId: 'self', toSessionId: 'peer', message: 'hello' },
    f.authorization
  )
  assert.equal(result.delivered, true)
  assert.equal(f.messages[0]?.sessionId, 'peer')
  assert.equal(f.messages[0]?.queued, true)
  assert.equal(f.messages[0]?.activate, false)
  assert.deepEqual(f.messages[0]?.peerOrigin, {
    sessionId: 'self',
    title: 'self',
  })
  assert.match(f.messages[0]?.message as string, /hello/)
})

for (const target of ['self', 'outside'])
  void test(`peer target ${target} cannot receive a message`, async (t) => {
    const f = fixture(t)
    await assert.rejects(
      f.service.sendPeerMessage(
        { fromSessionId: 'self', toSessionId: target, message: 'hello' },
        f.authorization
      )
    )
    assert.equal(f.messages.length, 0)
  })

void test('cold renderer waits for readiness before a peer message is dispatched', async (t) => {
  const f = fixture(t, false)
  const pending = f.service.sendPeerMessage(
    { fromSessionId: 'self', toSessionId: 'peer', message: 'hello' },
    f.authorization
  )
  assert.equal(f.messages.length, 0)
  f.bridge.markReady(f.sender)
  assert.equal((await pending).delivered, true)
})

void test('a visible real session in another folder can receive a peer message', async (t) => {
  const f = fixture(t)
  f.folders.push({
    folderId: 'other',
    title: null,
    updatedAt: 1,
    archivedAt: null,
    members: [{ sessionId: 'foreign', title: null, messageCount: 0, updatedAt: 1 }],
  })
  assert.equal(
    (
      await f.service.sendPeerMessage(
        { fromSessionId: 'self', toSessionId: 'foreign', message: '交叉核验' },
        f.authorization
      )
    ).toSessionId,
    'foreign'
  )
  assert.equal(f.messages[0]?.sessionId, 'foreign')
  assert.equal(Object.hasOwn(f.messages[0]!, 'folderId'), false)
})

void test('a peer removed while waiting for renderer readiness is not addressed using an old catalog', async (t) => {
  const f = fixture(t, false)
  const pending = f.service.sendPeerMessage(
    { fromSessionId: 'self', toSessionId: 'peer', message: 'hello' },
    f.authorization
  )
  f.folders[0]!.members.pop()
  f.bridge.markReady(f.sender)
  await assert.rejects(pending)
  assert.equal(f.messages.length, 0)
})

void test('revocation during peer resolution prevents any send', async (t) => {
  const f = fixture(t)
  f.options.sessions.resolveHookMemberSessionId = async (sessionId) => {
    f.revoke()
    return { sessionId, found: true }
  }
  await assert.rejects(
    f.service.sendPeerMessage(
      { fromSessionId: 'self', toSessionId: 'peer', message: 'hello' },
      f.authorization
    ),
    /revoked/
  )
  assert.equal(f.messages.length, 0)
})

void test('destroyed peer window cannot receive a task', async (t) => {
  const f = fixture(t)
  f.destroy()
  await assert.rejects(
    f.service.sendPeerMessage(
      { fromSessionId: 'self', toSessionId: 'peer', message: 'hello' },
      f.authorization
    )
  )
  assert.equal(f.messages.length, 0)
})

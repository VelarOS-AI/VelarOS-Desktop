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
      activeMemberSessionId: 'self',
      updatedAt: 1,
      archivedAt: null,
      members: ['self', 'peer'].map((sessionId) => ({
        sessionId,
        title: sessionId,
        space: 'project',
        workspaceRoot: '/work',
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
const spawnInput = { fromSessionId: 'self', purpose: 'run tests', initialTask: 'check the app' }

void test('peer message stays in the same folder, preserves source identity and does not focus the window', async (t) => {
  const f = fixture(t)
  const result = await f.service.sendPeerMessage(
    { fromSessionId: 'self', toSessionId: 'peer', message: 'hello' },
    f.authorization
  )
  assert.equal(result.delivered, true)
  assert.equal(f.messages[0]?.sessionId, 'peer')
  assert.deepEqual(f.messages[0]?.peerOrigin, {
    sessionId: 'self',
    title: 'self',
    folderId: 'folder',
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

void test('declined peer approval cannot create a member', async (t) => {
  const f = fixture(t)
  const result = await f.service.spawnMember(
    { ...spawnInput, requestApproval: async () => ({ approved: false, reason: 'declined' }) },
    f.authorization
  )
  assert.equal(result.approved, false)
  assert.equal(result.reason, 'declined')
  assert.equal(f.messages.length, 0)
})

void test('approved member inherits the current source workspace and space', async (t) => {
  const f = fixture(t)
  const result = await f.service.spawnMember(
    { ...spawnInput, requestApproval: async () => ({ approved: true, reason: null }) },
    f.authorization
  )
  assert.equal(result.approved, true)
  assert.equal(f.messages[0]?.folderId, 'folder')
  assert.equal(f.messages[0]?.workspaceRoot, '/work')
  assert.equal(f.messages[0]?.space, 'project')
  assert.equal(f.messages[0]?.sessionId, result.sessionId)
})

for (const space of [null, 'retired-workspace']) {
  void test(`unknown source space ${space} cannot silently become a different peer workspace`, async (t) => {
    const f = fixture(t)
    f.folders[0]!.members[0]!.space = space
    let approvals = 0
    await assert.rejects(
      f.service.spawnMember(
        {
          ...spawnInput,
          requestApproval: async () => {
            approvals++
            return { approved: true, reason: null }
          },
        },
        f.authorization
      ),
      TypeError
    )
    assert.equal(approvals, 0)
    assert.equal(f.messages.length, 0)
  })
}

for (const change of ['folder', 'workspace', 'space'] as const)
  void test(`changing ${change} during approval requires a new decision`, async (t) => {
    const f = fixture(t)
    await assert.rejects(
      f.service.spawnMember(
        {
          ...spawnInput,
          requestApproval: async () => {
            if (change === 'folder') f.folders[0]!.folderId = 'other'
            if (change === 'workspace') f.folders[0]!.members[0]!.workspaceRoot = '/different'
            if (change === 'space') f.folders[0]!.members[0]!.space = 'browser'
            return { approved: true, reason: null }
          },
        },
        f.authorization
      ),
      /changed while awaiting approval/
    )
    assert.equal(f.messages.length, 0)
  })

void test('caller cancellation after approval cannot create a new peer', async (t) => {
  const f = fixture(t)
  await assert.rejects(
    f.service.spawnMember(
      {
        ...spawnInput,
        requestApproval: async () => {
          f.revoke()
          return { approved: true, reason: null }
        },
      },
      f.authorization
    ),
    /revoked/
  )
  assert.equal(f.messages.length, 0)
})

void test('application close after approval prevents dispatch even for a local authorization', async (t) => {
  const f = fixture(t)
  await assert.rejects(
    f.service.spawnMember(
      {
        ...spawnInput,
        requestApproval: async () => {
          f.bridge.close()
          return { approved: true, reason: null }
        },
      },
      f.authorization
    ),
    /closed/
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

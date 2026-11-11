import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { VelarHookListSessionsData } from '@velaros/ipc'

import {
  buildPeerListing,
  findPeerContext,
  formatPeerMessage,
  resolvePeerTarget,
} from '../../../../src/main/domain/rules/HooksPeers'

const member = (sessionId: string) => ({
  sessionId,
  title: sessionId,
  messageCount: 0,
  updatedAt: 1,
})
const catalog: VelarHookListSessionsData = {
  sessions: [member('root')],
  folderCount: 2,
  folders: ['a', 'b'].map((folderId) => ({
    folderId,
    title: null,
    updatedAt: 1,
    archivedAt: null,
    members: [member(folderId)],
  })),
}

void test('peer discovery spans independent sessions and different folders without changing identity', () => {
  const context = findPeerContext(catalog, 'a')!
  assert.equal(context.selfSessionId, 'a')
  assert.deepEqual(
    buildPeerListing(context).peers.map(({ sessionId, isSelf }) => [sessionId, isSelf]),
    [
      ['root', false],
      ['a', true],
      ['b', false],
    ]
  )
  assert.equal(resolvePeerTarget({ context, targetSessionId: 'root' }), 'root')
  assert.equal(resolvePeerTarget({ context, targetSessionId: 'b' }), 'b')
  assert.equal(findPeerContext(catalog, ''), null)
  assert.equal(findPeerContext(catalog, 'missing'), null)
  assert.deepEqual(buildPeerListing(null), { peers: [] })
})

void test('source identity cannot target itself or an identity absent from the visible directory', () => {
  const context = findPeerContext(catalog, 'a')!
  assert.throws(() => resolvePeerTarget({ context, targetSessionId: 'a' }), /自身/)
  assert.throws(() => resolvePeerTarget({ context, targetSessionId: 'missing' }), {
    code: 'NOT_FOUND',
  })
})

void test('peer messages keep their actual source distinct from a user statement', () => {
  assert.match(formatPeerMessage('id', '项目核验', '核验接口'), /项目核验（id）/)
  assert.match(formatPeerMessage('id', null, '正文'), /来自 id/)
  assert.doesNotMatch(formatPeerMessage('id', ' ', '正文'), /（id）/)
  assert.match(formatPeerMessage('id', null, '正文'), /不是用户本人/)
})

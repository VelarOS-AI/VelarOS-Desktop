import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { VelarHookSessionFolderSummary } from '@velaros/ipc'

import {
  buildPeerListing,
  findPeerContext,
  formatPeerMessage,
  resolvePeerTarget,
} from '../../../../src/main/domain/rules/HooksPeers'

/** 同组寻址、身份投影和来源署名的规则回归。 */
function member(
  sessionId: string,
  overrides: Partial<VelarHookSessionFolderSummary['members'][number]> = {}
): VelarHookSessionFolderSummary['members'][number] {
  return {
    sessionId,
    space: 'project',
    workspaceRoot: '/work/repo',
    title: null,
    messageCount: 0,
    updatedAt: 1,
    ...overrides,
  }
}

function folder(
  folderId: string,
  members: VelarHookSessionFolderSummary['members'],
  overrides: Partial<VelarHookSessionFolderSummary> = {}
): VelarHookSessionFolderSummary {
  return {
    folderId,
    title: null,
    activeMemberSessionId: members[0]?.sessionId ?? '',
    updatedAt: 1,
    archivedAt: null,
    members,
    ...overrides,
  }
}

void describe('findPeerContext', () => {
  void it('在成员名单里命中会话，返回它所在的组', () => {
    const folders = [folder('f-1', [member('a'), member('b')]), folder('f-2', [member('c')])]
    const context = findPeerContext(folders, 'b')
    assert.equal(context?.folderId, 'f-1')
    assert.equal(context?.selfSessionId, 'b')
  })

  void it('会话不在任何组里时返回 null', () => {
    assert.equal(findPeerContext([folder('f-1', [member('a')])], 'zzz'), null)
  })

  void it('空 sessionId 返回 null——不能让空串意外命中某个组', () => {
    assert.equal(findPeerContext([folder('f-1', [member('a')])], ''), null)
  })
})

void describe('buildPeerListing', () => {
  void it('把自己标成 isSelf，其余标成同伴', () => {
    const context = findPeerContext([folder('f-1', [member('a'), member('b')])], 'a')
    const listing = buildPeerListing(context)
    assert.equal(listing.folderId, 'f-1')
    assert.deepEqual(
      listing.peers.map((peer) => [peer.sessionId, peer.isSelf]),
      [
        ['a', true],
        ['b', false],
      ]
    )
  })

  void it('没有组上下文时给空表而不是抛错', () => {
    assert.deepEqual(buildPeerListing(null), { folderId: null, peers: [] })
  })
})

void describe('resolvePeerTarget', () => {
  const context = findPeerContext([folder('f-1', [member('a'), member('b')])], 'a')!

  void it('同组成员原样放行', () => {
    assert.equal(resolvePeerTarget({ context, targetSessionId: 'b' }), 'b')
  })

  void it('投给自己被拒——那是调用方搞错了自己是谁，不是寻址失败', () => {
    assert.throws(() => resolvePeerTarget({ context, targetSessionId: 'a' }), /自己/)
  })

  void it('跨组投递被拒：组边界就是信任边界', () => {
    assert.throws(() => resolvePeerTarget({ context, targetSessionId: 'c' }), /不在本对话组/)
  })

  void it('拒绝跨组时把可寻址成员列进错误里，调用方不必再猜', () => {
    assert.throws(() => resolvePeerTarget({ context, targetSessionId: 'c' }), /a, b/)
  })
})

void describe('formatPeerMessage', () => {
  void it('带标题时署名用「标题（id）」', () => {
    const text = formatPeerMessage('sess-1', '迁移分支', '我要动 channels.ts')
    assert.match(text, /迁移分支（sess-1）/)
    assert.match(text, /我要动 channels\.ts/)
  })

  void it('没有标题时退回裸会话 id', () => {
    assert.match(formatPeerMessage('sess-1', null, '正文'), /来自 sess-1/)
  })

  void it('空白标题按没有标题处理，不留一个空括号', () => {
    const text = formatPeerMessage('sess-1', '   ', '正文')
    assert.match(text, /来自 sess-1/)
    assert.doesNotMatch(text, /（sess-1）/)
  })

  void it('正文里点明发信人不是用户本人——模型据此判断该不该照做', () => {
    assert.match(formatPeerMessage('sess-1', null, '正文'), /不是用户本人/)
  })
})

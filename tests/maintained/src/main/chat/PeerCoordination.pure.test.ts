import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { VelarHookSessionFolderSummary } from '@velaros/ipc'

import {
  buildPeerListing,
  findPeerContext,
  formatPeerMessage,
  resolvePeerTarget,
} from '../../../../../src/main/chat/PeerCoordination.pure'

/**
 * 同伴协调的纯判定层电池。
 *
 * 只测判定，不测投递：投递那一半要 `typedIpc`，而它把 `BrowserWindow` 当值导入 electron，
 * 整条 import 链在测试环境里加载不起来（同 `AgentEngines.test.ts`）。这也正是判定层被拆成
 * `.pure.ts` 的原因，与 renderer 侧 `hookExecutionModeAxis.pure.ts` 同一做法。
 *
 * 最要紧的断言是**组边界**：它是同伴通信的信任边界，判错了就是把消息投进别人的对话。
 */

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
    executionBinding: null,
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

describe('findPeerContext', () => {
  it('在成员名单里命中会话，返回它所在的组', () => {
    const folders = [folder('f-1', [member('a'), member('b')]), folder('f-2', [member('c')])]
    const context = findPeerContext(folders, 'b')
    assert.equal(context?.folderId, 'f-1')
    assert.equal(context?.selfSessionId, 'b')
  })

  it('会话不在任何组里时返回 null', () => {
    assert.equal(findPeerContext([folder('f-1', [member('a')])], 'zzz'), null)
  })

  it('空 sessionId 返回 null——不能让空串意外命中某个组', () => {
    assert.equal(findPeerContext([folder('f-1', [member('a')])], ''), null)
  })
})

describe('buildPeerListing', () => {
  it('把自己标成 isSelf，其余标成同伴', () => {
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

  it('成员执行体绑定只覆盖对应成员', () => {
    const context = findPeerContext(
      [
        folder('f-1', [
          member('a', {
            executionBinding: {
              kind: 'engine',
              engineId: 'claude-code',
              workspaceRoot: '/work',
            },
          }),
          member('b'),
        ]),
      ],
      'a'
    )
    assert.deepEqual(
      buildPeerListing(context).peers.map((peer) => peer.enginePowered),
      [true, false]
    )
  })

  it('成员级 engine 空间只覆盖它自己', () => {
    const context = findPeerContext(
      [folder('f-1', [member('a'), member('b', { space: 'engine' })])],
      'a'
    )
    assert.deepEqual(
      buildPeerListing(context).peers.map((peer) => peer.enginePowered),
      [false, true]
    )
  })

  it('没有组上下文时给空表而不是抛错', () => {
    assert.deepEqual(buildPeerListing(null), { folderId: null, peers: [] })
  })
})

describe('resolvePeerTarget', () => {
  const context = findPeerContext([folder('f-1', [member('a'), member('b')])], 'a')!

  it('同组成员原样放行', () => {
    assert.equal(resolvePeerTarget({ context, targetSessionId: 'b' }), 'b')
  })

  it('投给自己被拒——那是调用方搞错了自己是谁，不是寻址失败', () => {
    assert.throws(() => resolvePeerTarget({ context, targetSessionId: 'a' }), /自己/)
  })

  it('跨组投递被拒：组边界就是信任边界', () => {
    assert.throws(() => resolvePeerTarget({ context, targetSessionId: 'c' }), /不在本对话组/)
  })

  it('拒绝跨组时把可寻址成员列进错误里，调用方不必再猜', () => {
    assert.throws(() => resolvePeerTarget({ context, targetSessionId: 'c' }), /a, b/)
  })
})

describe('formatPeerMessage', () => {
  it('带标题时署名用「标题（id）」', () => {
    const text = formatPeerMessage('sess-1', '迁移分支', '我要动 channels.ts')
    assert.match(text, /迁移分支（sess-1）/)
    assert.match(text, /我要动 channels\.ts/)
  })

  it('没有标题时退回裸会话 id', () => {
    assert.match(formatPeerMessage('sess-1', null, '正文'), /来自 sess-1/)
  })

  it('空白标题按没有标题处理，不留一个空括号', () => {
    const text = formatPeerMessage('sess-1', '   ', '正文')
    assert.match(text, /来自 sess-1/)
    assert.doesNotMatch(text, /（sess-1）/)
  })

  it('正文里点明发信人不是用户本人——模型据此判断该不该照做', () => {
    assert.match(formatPeerMessage('sess-1', null, '正文'), /不是用户本人/)
  })
})

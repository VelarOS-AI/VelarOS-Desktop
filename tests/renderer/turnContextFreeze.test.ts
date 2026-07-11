import { describe, expect, test } from 'bun:test'

import { WorkspaceSpaceKind } from '../../packages/core/src/constants/workspaceSpaces'
import type { ChatMessage, TurnContextPeekSnapshot } from '../../packages/core/src/types'
import {
  applyTurnContextFreezeToMessage,
  freezeTurnContextForSend,
} from '../../src/renderer/src/utils/chat/turnContextFreeze'

function makeSnapshot(input: Partial<TurnContextPeekSnapshot> = {}): TurnContextPeekSnapshot {
  return {
    sessionId: 's1',
    space: WorkspaceSpaceKind.Project,
    capturedAt: 1,
    observedThrough: { 'workspace.editor-focus': { generation: 'g1', seq: 3 } },
    deltas: [
      {
        id: 'workspace.editor-focus#3',
        sourceId: 'workspace.editor-focus',
        seq: 3,
        occurredAt: 1,
        label: 'a.ts',
        summaryText: '编辑器焦点切换到 src/a.ts。',
      },
    ],
    anchors: [
      { sourceId: 'workspace.editor-focus', key: 'editor-focus', text: '编辑器焦点：src/a.ts' },
    ],
    anchorsHash: 'hash-a',
    overflowNotes: [],
    ...input,
  }
}

function userMessageWithReceipt(
  id: string,
  receipt: NonNullable<ChatMessage['turnContext']>['receipt'],
): ChatMessage {
  return {
    id,
    role: 'user',
    blocks: [],
    timestamp: 1,
    turnContext: { receipt, chips: [] },
  }
}

function userMessage(id: string): ChatMessage {
  return { id, role: 'user', blocks: [], timestamp: 1 }
}

const baseInput = {
  dismissedDeltaIds: [] as string[],
  space: WorkspaceSpaceKind.Project,
  contextViewId: null,
  history: [] as ChatMessage[],
  messageId: 'm-new',
}

describe('freezeTurnContextForSend', () => {
  test('无快照或 space 不匹配 → 完全不附加', () => {
    expect(freezeTurnContextForSend({ ...baseInput, snapshot: null })).toBeNull()
    expect(
      freezeTurnContextForSend({
        ...baseInput,
        snapshot: makeSnapshot({ space: WorkspaceSpaceKind.Browser }),
      }),
    ).toBeNull()
  })

  test('首个 receipt：anchors 重发且本消息成为载体', () => {
    const result = freezeTurnContextForSend({ ...baseInput, snapshot: makeSnapshot() })!
    expect(result.textBlock).toContain('编辑器焦点：src/a.ts')
    expect(result.textBlock).toContain('编辑器焦点切换到 src/a.ts。')
    expect(result.turnContext.receipt.anchorCarrierMessageId).toBe('m-new')
    expect(result.turnContext.chips).toEqual([
      { sourceId: 'workspace.editor-focus', label: 'a.ts' },
    ])
  })

  test('anchors 未变、无 delta、无 dismissed → null（0 字符护栏）', () => {
    const snapshot = makeSnapshot({ deltas: [] })
    const receipt = {
      observedThrough: snapshot.observedThrough,
      includedDeltaIds: [],
      dismissedDeltaIds: [],
      anchorGeneration: 'project|raw|hash-a',
      anchorCarrierMessageId: 'm-old',
    }
    const history = [userMessageWithReceipt('m-old', receipt)]

    expect(freezeTurnContextForSend({ ...baseInput, snapshot, history })).toBeNull()
  })

  test('全部 dismissed：无附加文本但 receipt 推进 cursor（删掉的不再重现）', () => {
    const snapshot = makeSnapshot()
    const receipt = {
      observedThrough: { 'workspace.editor-focus': { generation: 'g1', seq: 2 } },
      includedDeltaIds: [],
      dismissedDeltaIds: [],
      anchorGeneration: 'project|raw|hash-a',
      anchorCarrierMessageId: 'm-old',
    }
    const result = freezeTurnContextForSend({
      ...baseInput,
      snapshot,
      dismissedDeltaIds: ['workspace.editor-focus#3'],
      history: [userMessageWithReceipt('m-old', receipt)],
    })!

    expect(result.textBlock).toBeNull()
    expect(result.turnContext.chips).toEqual([])
    expect(result.turnContext.receipt.dismissedDeltaIds).toEqual(['workspace.editor-focus#3'])
    expect(result.turnContext.receipt.observedThrough['workspace.editor-focus']!.seq).toBe(3)
  })

  test('contextView.viewId 变化触发 anchors 重发', () => {
    const snapshot = makeSnapshot({ deltas: [] })
    const receipt = {
      observedThrough: snapshot.observedThrough,
      includedDeltaIds: [],
      dismissedDeltaIds: [],
      anchorGeneration: 'project|raw|hash-a',
      anchorCarrierMessageId: 'm-old',
    }
    const result = freezeTurnContextForSend({
      ...baseInput,
      snapshot,
      contextViewId: 'view-2',
      history: [userMessageWithReceipt('m-old', receipt)],
    })!

    expect(result.textBlock).toContain('编辑器焦点：src/a.ts')
    expect(result.turnContext.receipt.anchorCarrierMessageId).toBe('m-new')
  })

  test('source generation 变化（重启）触发 anchors 重发', () => {
    const snapshot = makeSnapshot({ deltas: [] })
    const receipt = {
      observedThrough: { 'workspace.editor-focus': { generation: 'g0-stale', seq: 9 } },
      includedDeltaIds: [],
      dismissedDeltaIds: [],
      anchorGeneration: 'project|raw|hash-a',
      anchorCarrierMessageId: 'm-old',
    }
    const result = freezeTurnContextForSend({
      ...baseInput,
      snapshot,
      history: [userMessageWithReceipt('m-old', receipt)],
    })!

    expect(result.textBlock).toContain('编辑器焦点：src/a.ts')
  })

  test('心跳：载体距今满 10 个 user 轮强制重发，不满不重发', () => {
    const snapshot = makeSnapshot({ deltas: [] })
    const receipt = {
      observedThrough: snapshot.observedThrough,
      includedDeltaIds: [],
      dismissedDeltaIds: [],
      anchorGeneration: 'project|raw|hash-a',
      anchorCarrierMessageId: 'm-carrier',
    }
    const fewTurns = [
      userMessageWithReceipt('m-carrier', receipt),
      ...[...Array(9).keys()].map((index) => userMessage(`m-u${index}`)),
    ]
    expect(freezeTurnContextForSend({ ...baseInput, snapshot, history: fewTurns })).toBeNull()

    const manyTurns = [
      userMessageWithReceipt('m-carrier', receipt),
      ...[...Array(10).keys()].map((index) => userMessage(`m-u${index}`)),
    ]
    const result = freezeTurnContextForSend({ ...baseInput, snapshot, history: manyTurns })!
    expect(result.textBlock).toContain('编辑器焦点：src/a.ts')
    expect(result.turnContext.receipt.anchorCarrierMessageId).toBe('m-new')
  })

  test('载体消息被裁剪找不到 → 视为超限重发', () => {
    const snapshot = makeSnapshot({ deltas: [] })
    const receipt = {
      observedThrough: snapshot.observedThrough,
      includedDeltaIds: [],
      dismissedDeltaIds: [],
      anchorGeneration: 'project|raw|hash-a',
      anchorCarrierMessageId: 'm-vanished',
    }
    const result = freezeTurnContextForSend({
      ...baseInput,
      snapshot,
      history: [userMessageWithReceipt('m-recent', receipt)],
    })

    expect(result?.textBlock).toContain('编辑器焦点：src/a.ts')
  })

  test('同输入同输出（冻结确定性）', () => {
    const input = { ...baseInput, snapshot: makeSnapshot() }
    expect(freezeTurnContextForSend(input)!.textBlock).toBe(
      freezeTurnContextForSend(input)!.textBlock!,
    )
  })
})

describe('applyTurnContextFreezeToMessage', () => {
  test('冻结块追加进 serialized.textBlocks 且不动 displayText', () => {
    const message: ChatMessage = {
      id: 'm1',
      role: 'user',
      blocks: [],
      timestamp: 1,
      serialized: { role: 'user', textBlocks: ['用户正文'], toolCalls: [] },
    }
    const freeze = freezeTurnContextForSend({ ...baseInput, snapshot: makeSnapshot() })!

    const next = applyTurnContextFreezeToMessage(message, freeze)
    expect(next.serialized!.textBlocks).toHaveLength(2)
    expect(next.serialized!.textBlocks[0]).toBe('用户正文')
    expect(next.turnContext).toBe(freeze.turnContext)
    // 原消息不被就地修改
    expect(message.serialized!.textBlocks).toHaveLength(1)
  })
})

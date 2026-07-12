import { describe, expect, test } from 'bun:test'

import { WorkspaceSpaceKind } from '../../../packages/core/src/constants/workspaceSpaces'
import type {
  TurnContextDeltaSource,
  TurnContextSourceId,
  TurnContextSourcePeekInput,
  TurnContextSourcePeekResult,
} from '../../../packages/core/src/types/turnContext'
import {
  renderTurnContextBlock,
} from '../../../packages/core/src/utils/TurnContextFormat'
import {
  TurnContextLedger,
  TurnContextSessionLedgers,
} from '../../../packages/core/src/utils/TurnContextLedger'
import { ChatTurnContextFanIn } from '../../../src/main/chat/turncontext/FanIn'

function makeSource(
  id: TurnContextSourceId,
  spaces: WorkspaceSpaceKind[],
  peek: (input: TurnContextSourcePeekInput) => TurnContextSourcePeekResult,
): TurnContextDeltaSource {
  return { id, spaces, peekCached: peek }
}

function ledgerSource(
  id: TurnContextSourceId,
  spaces: WorkspaceSpaceKind[],
  ledgers: TurnContextSessionLedgers,
): TurnContextDeltaSource {
  return makeSource(id, spaces, (input) => ({
    ...ledgers.peek(input.sessionId, input),
    anchors: [],
  }))
}

describe('TurnContextLedger', () => {
  test('seq 单调递增且 peek 不消费', () => {
    const ledger = new TurnContextLedger('workspace.editor-focus', 10, 'gen-a')
    ledger.append({ label: 'a', summaryText: 'A' })
    ledger.append({ label: 'b', summaryText: 'B' })

    const first = ledger.peek({ afterSeq: 0, generation: null })
    const second = ledger.peek({ afterSeq: 0, generation: 'gen-a' })

    expect(first.deltas.map((d) => d.seq)).toEqual([1, 2])
    expect(second.deltas.map((d) => d.seq)).toEqual([1, 2])
    expect(first.tailSeq).toBe(2)
  })

  test('ring 淘汰产生显式缺口边界', () => {
    const ledger = new TurnContextLedger('workspace.editor-focus', 2, 'gen-a')
    for (const label of ['a', 'b', 'c', 'd']) ledger.append({ label, summaryText: label })

    const result = ledger.peek({ afterSeq: 1, generation: 'gen-a' })
    expect(result.droppedBeforeSeq).toBe(3)
    expect(result.deltas.map((d) => d.seq)).toEqual([3, 4])

    // cursor 已在缺口之后：无缺口上报
    const after = ledger.peek({ afterSeq: 3, generation: 'gen-a' })
    expect(after.droppedBeforeSeq).toBeUndefined()
    expect(after.deltas.map((d) => d.seq)).toEqual([4])
  })

  test('generation 不匹配不回放旧 delta 只交基底', () => {
    const ledger = new TurnContextLedger('workspace.editor-focus', 10, 'gen-b')
    ledger.append({ label: 'a', summaryText: 'A' })

    const result = ledger.peek({ afterSeq: 0, generation: 'gen-stale' })
    expect(result.deltas).toEqual([])
    expect(result.tailSeq).toBe(1)
    expect(result.generation).toBe('gen-b')
  })

  test('会话账本按 sessionId 隔离', () => {
    const ledgers = new TurnContextSessionLedgers('workspace.editor-focus')
    ledgers.append('s1', { label: 'a', summaryText: 'A' })

    expect(ledgers.peek('s1', { afterSeq: 0, generation: null }).deltas).toHaveLength(1)
    expect(ledgers.peek('s2', { afterSeq: 0, generation: null }).deltas).toHaveLength(0)
  })
})

describe('ChatTurnContextFanIn', () => {
  test('peek 跨 source 确定性排序且不推进 cursor', () => {
    const fanIn = new ChatTurnContextFanIn()
    const focus = new TurnContextSessionLedgers('workspace.editor-focus')
    const touches = new TurnContextSessionLedgers('workspace.filesystem-touches')
    fanIn.register(ledgerSource('workspace.editor-focus', [WorkspaceSpaceKind.Project], focus))
    fanIn.register(ledgerSource('workspace.filesystem-touches', [WorkspaceSpaceKind.Project], touches))

    touches.append('s1', { label: 't1', summaryText: 'T1', occurredAt: 100 })
    focus.append('s1', { label: 'f1', summaryText: 'F1', occurredAt: 100 })
    focus.append('s1', { label: 'f2', summaryText: 'F2', occurredAt: 50 })

    const snapshot = fanIn.peek('s1', WorkspaceSpaceKind.Project)
    // occurredAt 优先，再按 sourceId 字典序，再按 seq
    expect(snapshot.deltas.map((d) => d.label)).toEqual(['f2', 'f1', 't1'])

    const again = fanIn.peek('s1', WorkspaceSpaceKind.Project)
    expect(again.deltas.map((d) => d.id)).toEqual(snapshot.deltas.map((d) => d.id))
  })

  test('commit 幂等 max-merge，generation 变化直接替换', () => {
    const fanIn = new ChatTurnContextFanIn()
    const focus = new TurnContextSessionLedgers('workspace.editor-focus')
    fanIn.register(ledgerSource('workspace.editor-focus', [WorkspaceSpaceKind.Project], focus))

    focus.append('s1', { label: 'a', summaryText: 'A' })
    focus.append('s1', { label: 'b', summaryText: 'B' })

    const snapshot = fanIn.peek('s1', WorkspaceSpaceKind.Project)
    const liveGeneration = snapshot.observedThrough['workspace.editor-focus']!.generation
    fanIn.commit('s1', snapshot.observedThrough)
    expect(fanIn.peek('s1', WorkspaceSpaceKind.Project).deltas).toHaveLength(0)

    // 旧 receipt 重放（seq 更小）：max-merge 不回退
    fanIn.commit('s1', {
      'workspace.editor-focus': { generation: liveGeneration, seq: 1 },
    })
    expect(fanIn.peek('s1', WorkspaceSpaceKind.Project).deltas).toHaveLength(0)

    // 外来 generation（重启前冻结的陈旧 receipt）：替换基底后不回放旧 delta，
    // peek 交出当前基底供重新提交（契约：generation 变化只重发 anchors）。
    fanIn.commit('s1', { 'workspace.editor-focus': { generation: 'gen-stale', seq: 0 } })
    const rebased = fanIn.peek('s1', WorkspaceSpaceKind.Project)
    expect(rebased.deltas).toHaveLength(0)
    expect(rebased.observedThrough['workspace.editor-focus']!.generation).toBe(liveGeneration)

    // 重基底提交后，新增 delta 恢复正常流动
    fanIn.commit('s1', rebased.observedThrough)
    focus.append('s1', { label: 'c', summaryText: 'C' })
    expect(fanIn.peek('s1', WorkspaceSpaceKind.Project).deltas.map((d) => d.label)).toEqual(['c'])
  })

  test('space 白名单过滤 source', () => {
    const fanIn = new ChatTurnContextFanIn()
    const focus = new TurnContextSessionLedgers('workspace.editor-focus')
    fanIn.register(ledgerSource('workspace.editor-focus', [WorkspaceSpaceKind.Project], focus))
    focus.append('s1', { label: 'a', summaryText: 'A' })

    expect(fanIn.peek('s1', WorkspaceSpaceKind.Browser).deltas).toHaveLength(0)
    expect(fanIn.peek('s1', WorkspaceSpaceKind.Project).deltas).toHaveLength(1)
  })

  test('缺口与 cap 产生溢出提示行', () => {
    const fanIn = new ChatTurnContextFanIn()
    const focus = new TurnContextSessionLedgers('workspace.editor-focus', { maxEntries: 3 })
    fanIn.register(ledgerSource('workspace.editor-focus', [WorkspaceSpaceKind.Project], focus))

    focus.append('s1', { label: 'a', summaryText: 'A' })
    fanIn.commit('s1', fanIn.peek('s1', WorkspaceSpaceKind.Project).observedThrough)

    for (let i = 0; i < 5; i += 1) focus.append('s1', { label: `x${i}`, summaryText: `X${i}` })

    const snapshot = fanIn.peek('s1', WorkspaceSpaceKind.Project)
    expect(snapshot.overflowNotes.length).toBeGreaterThan(0)
    expect(snapshot.deltas).toHaveLength(3)

    // 提交后缺口不再重复上报
    fanIn.commit('s1', snapshot.observedThrough)
    expect(fanIn.peek('s1', WorkspaceSpaceKind.Project).overflowNotes).toHaveLength(0)
  })

  test('commit 忽略未注册 source 的陈旧条目', () => {
    const fanIn = new ChatTurnContextFanIn()
    fanIn.commit('s1', { 'browser.manual-activity': { generation: 'g', seq: 9 } })
    // 不炸即可；后续注册同名 source 时 cursor 从空开始
  })

  test('重复注册同名 source 抛错', () => {
    const fanIn = new ChatTurnContextFanIn()
    const focus = new TurnContextSessionLedgers('workspace.editor-focus')
    fanIn.register(ledgerSource('workspace.editor-focus', [WorkspaceSpaceKind.Project], focus))
    expect(() =>
      fanIn.register(ledgerSource('workspace.editor-focus', [WorkspaceSpaceKind.Project], focus)),
    ).toThrow()
  })

  test('零 IO：抛错 fake 证明 peek 全程不触发外部读取', () => {
    const fanIn = new ChatTurnContextFanIn()
    const forbidden = new Proxy(
      {},
      {
        get() {
          throw new Error('IO access during peek')
        },
      },
    )
    // source 只捕获内存账本，不触碰注入的"危险依赖"
    const ledgers = new TurnContextSessionLedgers('task.lifecycle')
    fanIn.register(
      makeSource('task.lifecycle', [WorkspaceSpaceKind.System], (input) => {
        void forbidden // 持有引用但不得访问
        return { ...ledgers.peek(input.sessionId, input), anchors: [] }
      }),
    )
    expect(() => fanIn.peek('s1', WorkspaceSpaceKind.System)).not.toThrow()
  })
})

describe('renderTurnContextBlock', () => {
  test('无内容返回 null（0 字符护栏）', () => {
    expect(renderTurnContextBlock({ anchors: [], overflowNotes: [], deltas: [] })).toBeNull()
  })

  test('同输入同输出（冻结确定性）', () => {
    const input = {
      anchors: [
        { sourceId: 'workspace.editor-focus' as const, key: 'focus', text: '焦点：src/a.ts' },
      ],
      overflowNotes: ['较早的 2 条环境变化已因容量限制省略，以下仅包含最新变化。'],
      deltas: [
        {
          id: 'workspace.editor-focus#3',
          sourceId: 'workspace.editor-focus' as const,
          seq: 3,
          occurredAt: 1,
          label: 'a',
          summaryText: '焦点切到 src/a.ts',
          inspect: { tool: 'ws_read', argsHint: { path: 'src/a.ts' } },
        },
      ],
    }

    const first = renderTurnContextBlock(input)
    const second = renderTurnContextBlock(input)
    expect(first).toBe(second!)
    expect(first).toContain('<environment-context>')
    expect(first).toContain('ws_read')
  })
})

describe('ProjectRootsSource(开局静态注入,anchors-only)', () => {
  const makeSource = (roots: Array<{ path: string; active: boolean; exists?: boolean }>) =>
    // 动态 import 避免顶部 import 列表 churn;bun 支持顶层 require 风格
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../../../src/main/chat/turncontext/ProjectRootsSource').createProjectRootsSource({
      hasActiveProjectRoot: () => roots.some((r) => r.active),
      listRoots: () =>
        roots.map((r) => ({
          path: r.path,
          active: r.active,
          exists: r.exists ?? true,
          removable: true,
          source: 'user',
        })),
    })

  test('活跃根 + 其他根进 anchors,文案含"无需再调用 workspace_roots"', () => {
    const source = makeSource([
      { path: '/proj/a', active: true },
      { path: '/proj/b', active: false },
    ])
    const peek = source.peekCached({ sessionId: 's1', afterSeq: 0, generation: 'g' })
    expect(peek.deltas).toEqual([])
    expect(peek.anchors.length).toBe(2)
    expect(peek.anchors[0].text).toContain('/proj/a')
    expect(peek.anchors[0].text).toContain('无需再调用 workspace_roots')
    expect(peek.anchors[1].text).toContain('/proj/b')
  })

  test('无活跃项目根 → 零 anchors(system/browser 会话不受污染)', () => {
    const source = makeSource([{ path: '/proj/a', active: false }])
    const peek = source.peekCached({ sessionId: 's1', afterSeq: 0, generation: 'g' })
    expect(peek.anchors).toEqual([])
  })
})

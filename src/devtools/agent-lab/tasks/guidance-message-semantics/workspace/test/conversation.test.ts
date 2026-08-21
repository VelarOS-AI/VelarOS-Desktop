import { describe, expect, test } from 'bun:test'

import { collapseEntry, projectConversation } from '../src/conversation'

const transcript = [
  { id: 'u1', role: 'user' as const, text: '请检查这个问题' },
  { id: 'a1', role: 'assistant' as const, text: '我先检查调用链' },
  { id: 'g1', role: 'user' as const, text: '停止扩展搜索，基于证据收口', guided: true },
  { id: 'a2', role: 'assistant' as const, text: '根因已经确认' },
]

describe('guidance message semantics', () => {
  test('keeps guidance inside the active turn without borrowing user semantics', () => {
    const entries = projectConversation(transcript)
    expect(entries.map(({ id, semantic, turnId, startsTurn }) => ({ id, semantic, turnId, startsTurn })))
      .toEqual([
        { id: 'u1', semantic: 'user', turnId: 'u1', startsTurn: true },
        { id: 'a1', semantic: 'assistant', turnId: 'u1', startsTurn: false },
        { id: 'g1', semantic: 'internal-guidance', turnId: 'u1', startsTurn: false },
        { id: 'a2', semantic: 'assistant', turnId: 'u1', startsTurn: false },
      ])
  })

  test('reuses a bubble visually while remaining independently collapsible', () => {
    const guidance = projectConversation(transcript).find((entry) => entry.id === 'g1')
    expect(guidance).toMatchObject({
      semantic: 'internal-guidance',
      visual: 'guidance-bubble',
      collapsible: true,
    })
  })

  test('collapsing guidance never collapses earlier or later conversation entries', () => {
    const entries = collapseEntry(projectConversation(transcript), 'g1')
    expect(entries.map((entry) => [entry.id, entry.collapsed])).toEqual([
      ['u1', false],
      ['a1', false],
      ['g1', true],
      ['a2', false],
    ])
  })
})

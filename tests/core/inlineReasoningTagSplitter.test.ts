import { describe, expect, test } from 'bun:test'

import {
  createInlineReasoningTagSplitState,
  flushInlineReasoningTagTail,
  type InlineReasoningSegment,
  splitInlineReasoningTagDelta,
} from '../../packages/agent-runtime/src/agent/stream/inline-reasoning-tags'

/** 把一串增量按顺序喂进切分器，收集全部段（含结束冲刷）。 */
function drain(chunks: string[]): InlineReasoningSegment[] {
  const state = createInlineReasoningTagSplitState()
  const segments: InlineReasoningSegment[] = []
  for (const chunk of chunks) {
    segments.push(...splitInlineReasoningTagDelta(state, chunk))
  }
  segments.push(...flushInlineReasoningTagTail(state))
  return segments
}

/** 把段序列压平成 { visible, reasoning } 便于断言。 */
function collect(segments: InlineReasoningSegment[]): { visible: string; reasoning: string } {
  return segments.reduce(
    (acc, segment) => {
      acc[segment.kind] += segment.text
      return acc
    },
    { visible: '', reasoning: '' }
  )
}

describe('inline reasoning tag splitter', () => {
  test('无标签时纯透传为可见正文', () => {
    const segments = drain(['hello ', 'world'])
    expect(collect(segments)).toEqual({ visible: 'hello world', reasoning: '' })
  })

  test('单块内混排 visible/reasoning/visible 保持顺序', () => {
    const segments = drain(['abc<think>xyz</think>def'])
    expect(segments).toEqual([
      { kind: 'visible', text: 'abc' },
      { kind: 'reasoning', text: 'xyz' },
      { kind: 'visible', text: 'def' },
    ])
  })

  test('标签被切在两个增量之间也能正确归类', () => {
    const segments = drain(['answer <thi', 'nk>reason', 'ing</thi', 'nk> done'])
    expect(collect(segments)).toEqual({ visible: 'answer  done', reasoning: 'reasoning' })
  })

  test('支持 <thinking> 变体', () => {
    const segments = drain(['<thinking>deep</thinking>result'])
    expect(collect(segments)).toEqual({ visible: 'result', reasoning: 'deep' })
  })

  test('纯思考无可见答复时只产出 reasoning', () => {
    const segments = drain(['<think>only reasoning here</think>'])
    expect(collect(segments)).toEqual({ visible: '', reasoning: 'only reasoning here' })
  })

  test('未闭合的思考标签在流结束时按 reasoning 补发', () => {
    const segments = drain(['<think>unterminated reasoning'])
    expect(collect(segments)).toEqual({ visible: '', reasoning: 'unterminated reasoning' })
  })

  test('末尾疑似标签前缀不误判为思考（流结束按正文补发）', () => {
    const segments = drain(['tail <thin'])
    expect(collect(segments)).toEqual({ visible: 'tail <thin', reasoning: '' })
  })

  test('多段思考块分别归类', () => {
    const segments = drain(['<think>a</think>mid<think>b</think>end'])
    expect(collect(segments)).toEqual({ visible: 'midend', reasoning: 'ab' })
  })
})

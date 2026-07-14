import { describe, expect, it } from 'vitest'

import type { ChatSuggestionItem } from '@velaros/core/types'

import {
  isNextStepSuggestionExactMatch,
  matchNextStepSuggestionPrefix,
} from '../src/hooks/chat/composer/nextStepSuggestionCompletion.pure'

const suggestions: ChatSuggestionItem[] = [
  {
    id: 'verify',
    title: 'ignored title',
    prompt: '验证改动并运行相关测试',
    reason: 'ignored reason',
    confidence: 0.9,
  },
  {
    id: 'review',
    title: 'ignored title',
    prompt: '检查改动是否符合预期',
    reason: 'ignored reason',
    confidence: 0.8,
  },
]

describe('next-step suggestion prefix matching', () => {
  it('stays closed for an empty composer', () => {
    expect(matchNextStepSuggestionPrefix(suggestions, '   ')).toEqual([])
  })

  it('returns only prompts that begin with the current input', () => {
    expect(matchNextStepSuggestionPrefix(suggestions, '验证')).toEqual([suggestions[0]])
    expect(matchNextStepSuggestionPrefix(suggestions, '改动')).toEqual([])
    expect(matchNextStepSuggestionPrefix(suggestions, '验证\n改动')).toEqual([])
  })

  it('treats whitespace and case differences as the same completion text', () => {
    const english = [{ ...suggestions[0], prompt: 'Review   the current diff' }]

    expect(matchNextStepSuggestionPrefix(english, ' review the')).toEqual(english)
    expect(isNextStepSuggestionExactMatch(english[0], 'review the current diff')).toBe(true)
  })
})

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  NoNextStepSuggestionHighlightIndex,
  resolveNextStepSuggestionHighlightIndex,
  resolveNextStepSuggestionKeyboardAction,
} from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/composer/nextStepSuggestionCompletion.pure'

void describe('next-step suggestion keyboard navigation', () => {
  void test('starts at the edge that matches the arrow direction', () => {
    assert.equal(
      resolveNextStepSuggestionHighlightIndex(NoNextStepSuggestionHighlightIndex, 3, 'down'),
      0
    )
    assert.equal(
      resolveNextStepSuggestionHighlightIndex(NoNextStepSuggestionHighlightIndex, 3, 'up'),
      2
    )
  })

  void test('wraps at both ends and stays empty without suggestions', () => {
    assert.equal(resolveNextStepSuggestionHighlightIndex(2, 3, 'down'), 0)
    assert.equal(resolveNextStepSuggestionHighlightIndex(0, 3, 'up'), 2)
    assert.equal(
      resolveNextStepSuggestionHighlightIndex(NoNextStepSuggestionHighlightIndex, 0, 'down'),
      NoNextStepSuggestionHighlightIndex
    )
  })

  void test('routes escape to dismiss and enter to the highlighted suggestion', () => {
    assert.deepEqual(
      resolveNextStepSuggestionKeyboardAction(
        'Escape',
        NoNextStepSuggestionHighlightIndex,
        3,
        true,
        true
      ),
      { kind: 'dismiss' }
    )
    assert.deepEqual(resolveNextStepSuggestionKeyboardAction('Enter', 1, 3, true, true), {
      kind: 'submit',
      index: 1,
    })
    assert.deepEqual(
      resolveNextStepSuggestionKeyboardAction(
        'Enter',
        NoNextStepSuggestionHighlightIndex,
        3,
        true,
        true
      ),
      { kind: 'ignore' }
    )
  })

  void test('opens a dismissed panel from its last suggestion with arrow up', () => {
    assert.deepEqual(
      resolveNextStepSuggestionKeyboardAction(
        'ArrowUp',
        NoNextStepSuggestionHighlightIndex,
        3,
        false,
        true
      ),
      { kind: 'open', index: 2 }
    )
    assert.deepEqual(
      resolveNextStepSuggestionKeyboardAction(
        'ArrowDown',
        NoNextStepSuggestionHighlightIndex,
        3,
        false,
        true
      ),
      { kind: 'ignore' }
    )
  })

  void test('dismisses with backspace only when the input is empty', () => {
    assert.deepEqual(
      resolveNextStepSuggestionKeyboardAction(
        'Backspace',
        NoNextStepSuggestionHighlightIndex,
        3,
        true,
        true
      ),
      { kind: 'dismiss' }
    )
    assert.deepEqual(
      resolveNextStepSuggestionKeyboardAction(
        'Backspace',
        NoNextStepSuggestionHighlightIndex,
        3,
        true,
        false
      ),
      { kind: 'ignore' }
    )
  })

  void test('removes attachments from the end before dismissing the panel', () => {
    assert.deepEqual(
      resolveNextStepSuggestionKeyboardAction(
        'Backspace',
        NoNextStepSuggestionHighlightIndex,
        3,
        true,
        true,
        2
      ),
      { kind: 'remove-attachment', dismissWhenEmpty: false, index: 1 }
    )
    assert.deepEqual(
      resolveNextStepSuggestionKeyboardAction(
        'Backspace',
        NoNextStepSuggestionHighlightIndex,
        3,
        true,
        true,
        1
      ),
      { kind: 'remove-attachment', dismissWhenEmpty: true, index: 0 }
    )
  })
})

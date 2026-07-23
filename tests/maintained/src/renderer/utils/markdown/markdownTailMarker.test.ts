import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { activateMarkdownTailMarker } from '../../../../../../apps/desktop/src/renderer/src/utils/markdown/markdownTailMarker.utils'

interface FakeElementOptions {
  nextElementSibling?: FakeElement
  parentElement?: FakeElement
  previousElementSibling?: FakeElement
}

class FakeElement {
  readonly dataset: Record<string, string> = {}
  readonly nextElementSibling: Nullable<FakeElement>
  readonly parentElement: Nullable<FakeElement>
  readonly previousElementSibling: Nullable<FakeElement>

  constructor(options: FakeElementOptions = {}) {
    this.nextElementSibling = options.nextElementSibling ?? null
    this.parentElement = options.parentElement ?? null
    this.previousElementSibling = options.previousElementSibling ?? null
  }
}

function createContainer(inlineSlots: FakeElement[], fallbackSlot: FakeElement): HTMLElement {
  return {
    querySelectorAll(selector: string): FakeElement[] {
      return selector === '.inline' ? inlineSlots : [fallbackSlot]
    },
  } as unknown as HTMLElement
}

void describe('Markdown tail marker placement', () => {
  void test('keeps the marker inline when the final Markdown block contains the final inline slot', () => {
    const markdownRoot = new FakeElement()
    const finalBlock = new FakeElement({ parentElement: markdownRoot })
    const inlineSlot = new FakeElement({ parentElement: finalBlock })
    const fallbackSlot = new FakeElement({ previousElementSibling: markdownRoot })

    activateMarkdownTailMarker({
      container: createContainer([inlineSlot], fallbackSlot),
      inlineSlotSelector: '.inline',
      fallbackSlotSelector: '.fallback',
    })

    assert.equal(inlineSlot.dataset.activeTailMarker, 'true')
    assert.equal(fallbackSlot.dataset.activeTailMarker, undefined)
  })

  void test('moves the marker after a terminal table instead of leaving it on an earlier paragraph', () => {
    const markdownRoot = new FakeElement()
    const tableBlock = new FakeElement({ parentElement: markdownRoot })
    const earlierParagraph = new FakeElement({
      nextElementSibling: tableBlock,
      parentElement: markdownRoot,
    })
    const earlierParagraphSlot = new FakeElement({ parentElement: earlierParagraph })
    const fallbackSlot = new FakeElement({ previousElementSibling: markdownRoot })

    activateMarkdownTailMarker({
      container: createContainer([earlierParagraphSlot], fallbackSlot),
      inlineSlotSelector: '.inline',
      fallbackSlotSelector: '.fallback',
    })

    assert.equal(earlierParagraphSlot.dataset.activeTailMarker, undefined)
    assert.equal(fallbackSlot.dataset.activeTailMarker, 'true')
  })

  void test('detects a terminal non-paragraph block nested inside the final container', () => {
    const markdownRoot = new FakeElement()
    const finalContainer = new FakeElement({ parentElement: markdownRoot })
    const nestedCodeBlock = new FakeElement({ parentElement: finalContainer })
    const nestedParagraph = new FakeElement({
      nextElementSibling: nestedCodeBlock,
      parentElement: finalContainer,
    })
    const nestedParagraphSlot = new FakeElement({ parentElement: nestedParagraph })
    const fallbackSlot = new FakeElement({ previousElementSibling: markdownRoot })

    activateMarkdownTailMarker({
      container: createContainer([nestedParagraphSlot], fallbackSlot),
      inlineSlotSelector: '.inline',
      fallbackSlotSelector: '.fallback',
    })

    assert.equal(nestedParagraphSlot.dataset.activeTailMarker, undefined)
    assert.equal(fallbackSlot.dataset.activeTailMarker, 'true')
  })

  void test('uses the fallback for terminal non-paragraph blocks without any inline candidate', () => {
    const markdownRoot = new FakeElement()
    const fallbackSlot = new FakeElement({ previousElementSibling: markdownRoot })

    activateMarkdownTailMarker({
      container: createContainer([], fallbackSlot),
      inlineSlotSelector: '.inline',
      fallbackSlotSelector: '.fallback',
    })

    assert.equal(fallbackSlot.dataset.activeTailMarker, 'true')
  })
})

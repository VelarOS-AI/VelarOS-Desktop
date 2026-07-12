import '../../setup/bunExtensions'

import { Text } from '@codemirror/state'
import { describe, expect, test } from 'bun:test'

import { buildWorkbenchIdeaIndentGuideColumnsForLineRange } from '../../../src/renderer/src/features/workbench/models/editor/workbenchIndentGuides'

describe('workbench indent guide viewport calculation', () => {
  test('limits work to the visible line buffer in a large document', () => {
    const doc = Text.of(
      Array.from({ length: 50_000 }, (_, index) =>
        index % 20 === 0 ? 'function block() {' : index % 20 === 19 ? '}' : '  const value = true'
      )
    )

    const columns = buildWorkbenchIdeaIndentGuideColumnsForLineRange(doc, 2, 25_000, 25_040)

    expect([...columns.keys()].every((line) => line >= 24_940 && line <= 25_100)).toBe(true)
    expect(columns.size).toBeLessThanOrEqual(161)
  })

  test('keeps a guide when the viewport starts inside a long indented block', () => {
    const doc = Text.of([
      'function block() {',
      '  if (enabled) {',
      ...Array(500).fill('    const value = true'),
      '  }',
      '}',
    ])

    const columns = buildWorkbenchIdeaIndentGuideColumnsForLineRange(doc, 2, 250, 260, 10)

    expect(columns.get(250)).toContain(2)
  })
})

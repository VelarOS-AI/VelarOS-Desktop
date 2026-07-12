import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

const WorkbenchStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
)

function readSelectorBlock(source: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`).exec(source)

  return match?.[1] ?? ''
}

describe('workbench CodeMirror completion tooltip layout', () => {
  test('keeps the first text column inside the rounded fixed-gutter boundary', () => {
    const source = readFileSync(WorkbenchStylePath, 'utf8')
    const gutterStyles = readSelectorBlock(
      source,
      '.codeMirrorEditor :global(.cm-gutters)'
    )

    expect(gutterStyles).toContain('margin-inline-end: 1px')
    expect(gutterStyles).toContain('border-right: 1px solid var(--workbench-border)')

    // CodeMirror clips when cursorRight < roundedVisibleLeft - 0.1. The
    // Workbench gutter currently renders fractionally below its offsetWidth.
    const gutterLeft = 401
    const renderedGutterWidth = 54.8515625
    const roundedGutterWidth = 55
    const cursorRightAtColumnOne = gutterLeft + renderedGutterWidth
    const visibleLeft = gutterLeft + roundedGutterWidth

    expect(cursorRightAtColumnOne).toBeLessThan(visibleLeft - 0.1)
    expect(cursorRightAtColumnOne + 1).toBeGreaterThanOrEqual(visibleLeft - 0.1)
  })
})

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

describe('workbench editor tab list menu style', () => {
  test('keeps the overflow tab list compact with visible hover rows', () => {
    const source = readFileSync(WorkbenchStylePath, 'utf8')

    expect(readSelectorBlock(source, '.editorTabListMenu')).toContain('width: 168px')
    expect(readSelectorBlock(source, '.editorTabListMenu')).toContain('padding: 2px')
    expect(readSelectorBlock(source, '.editorTabListItem')).toContain('min-height: 22px')
    expect(readSelectorBlock(source, '.editorTabListMain')).toContain('height: 22px')
    expect(readSelectorBlock(source, '.editorTabListMain')).toContain('padding-inline: 4px 2px')
    expect(readSelectorBlock(source, '.editorTabListClose')).toContain('width: 17px')
    expect(readSelectorBlock(source, '.editorTabListClose')).toContain('height: 17px')
    expect(readSelectorBlock(source, '.editorTabListClose')).toContain('margin-right: 2px')
    expect(source).toContain('.editorTabListItem:hover,')
    expect(readSelectorBlock(source, '.editorTabListItem:focus-within')).toContain(
      'background: var(--workbench-hover)'
    )
    expect(readSelectorBlock(source, ".editorTabListItem[data-active='true']")).toContain(
      'background: var(--workbench-selection-bg)'
    )
    expect(readSelectorBlock(source, ".editorTabListItem[data-active='true']")).toContain(
      'color: var(--workbench-text)'
    )
    expect(source).toContain(".editorTabListItem[data-active='true']:hover,")
    expect(
      readSelectorBlock(source, ".editorTabListItem[data-active='true']:focus-within")
    ).toContain('background: var(--workbench-selection-bg)')
  })
})

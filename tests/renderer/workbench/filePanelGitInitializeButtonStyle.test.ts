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

describe('workbench file panel Git initialize button style', () => {
  test('keeps the default button surface transparent', () => {
    const source = readFileSync(WorkbenchStylePath, 'utf8')

    expect(readSelectorBlock(source, '.filePanelGitInitializeButton')).toContain(
      'background: transparent'
    )
    expect(
      readSelectorBlock(
        source,
        '.filePanelGitInitializeButton:hover:not(:disabled),\n.filePanelGitInitializeButton:focus-visible'
      )
    ).toContain('background: var(--chrome-rail-hover-bg)')
  })
})

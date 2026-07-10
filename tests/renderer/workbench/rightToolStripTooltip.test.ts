import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

const RightToolStripPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/components/chrome/RightToolStrip.tsx'
)
const WorkbenchStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
)

function readSelectorBlock(source: string, selector: string): string {
  return readSelectorBlocks(source, selector)[0] ?? ''
}

function readSelectorBlocks(source: string, selector: string): string[] {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const matches = source.matchAll(
    new RegExp(`(?:^|\\n)${escapedSelector}\\s*\\{([^}]*)\\}`, 'gu')
  )

  return [...matches].map((match) => match[1] ?? '')
}

describe('workbench right tool strip tooltip', () => {
  test('shows the AI chat button label in a left-side hover bubble', () => {
    const source = readFileSync(RightToolStripPath, 'utf8')
    const css = readFileSync(WorkbenchStylePath, 'utf8')

    expect(source).toContain('styles.rightToolButtonTooltip')
    expect(source).toContain("{t('workbench.aiChatToolWindow')}")
    expect(
      readSelectorBlocks(css, '.rightToolRail').some((block) =>
        block.includes('overflow: visible')
      )
    ).toBe(true)
    expect(readSelectorBlock(css, '.rightToolButton')).toContain('overflow: visible')
    expect(readSelectorBlock(css, '.rightToolButtonTooltip')).toContain('right: calc(100% + 8px)')
    expect(
      readSelectorBlock(css, '.rightToolButton:hover .rightToolButtonTooltip,\n.rightToolButton:focus-visible .rightToolButtonTooltip')
    ).toContain('opacity: 1')
  })
})

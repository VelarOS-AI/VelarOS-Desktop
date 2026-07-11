import { readFileSync } from 'node:fs'

import { describe, expect, test } from 'bun:test'

import { shouldInitiallyExpandToolActivityDisclosure } from '../../../src/renderer/src/components/chat/conversation/tools/MessageToolActivity'

const messageBubbleStyles = readFileSync(
  new URL(
    '../../../src/renderer/src/styles/components/chat/conversation/bubbles/MessageBubble.module.css',
    import.meta.url
  ),
  'utf8'
)

describe('tool activity disclosure initial state', () => {
  test('mounts recently processed activity expanded so the collapse transition has a start state', () => {
    expect(
      shouldInitiallyExpandToolActivityDisclosure({
        autoCollapseOnMount: true,
        defaultExpanded: false,
        shouldKeepExpanded: false,
      })
    ).toBe(true)
  })

  test('keeps already settled activity collapsed by default', () => {
    expect(
      shouldInitiallyExpandToolActivityDisclosure({
        autoCollapseOnMount: false,
        defaultExpanded: false,
        shouldKeepExpanded: false,
      })
    ).toBe(false)
  })

  test('animates the disclosure chevron between collapsed and expanded rotations', () => {
    const collapsedRule = messageBubbleStyles.match(/\.toolActivityChevron\s*\{([^}]*)\}/)?.[1]
    const expandedRule = messageBubbleStyles.match(
      /\.toolActivityChevronExpanded\s*\{([^}]*)\}/
    )?.[1]

    expect(collapsedRule).toContain('transform: rotate(0deg)')
    expect(collapsedRule).toContain('transition: transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)')
    expect(expandedRule).toContain('transform: rotate(90deg)')
  })
})

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

const MessageBubbleStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/components/chat/conversation/bubbles/MessageBubble.module.css'
)
const ProductStylePath = resolve(
  import.meta.dir,
  '../../../packages/ui/src/styles/components/product.css'
)

describe('compact tool row detail bubble layering', () => {
  test('keeps compact tool row content on one line by shrinking the middle text', () => {
    const source = readFileSync(ProductStylePath, 'utf8')

    const rowRule = source.match(/\.velar-compact-tool-row\s*\{[^}]+\}/)
    const overlayRowRule = source.match(
      /\.velar-compact-tool-row:has\(\.velar-compact-tool-row-action-slot-overlay\)\s*\{[^}]+\}/
    )
    const labelRule = source.match(/\.velar-compact-tool-row-label\s*\{[^}]+\}/)
    const detailRule = source.match(/\.velar-compact-tool-row-detail\s*\{[^}]+\}/)

    expect(rowRule?.[0]).toContain('flex-wrap: nowrap')
    expect(overlayRowRule?.[0]).toContain('padding-right:')
    expect(labelRule?.[0]).toContain('overflow: hidden')
    expect(labelRule?.[0]).toContain('text-overflow: ellipsis')
    expect(labelRule?.[0]).toContain('white-space: nowrap')
    expect(detailRule?.[0]).toContain('flex: 1 1 0')
    expect(detailRule?.[0]).not.toContain('flex-basis: 12rem')
  })

  test('keeps merged row count visible when the copy action overlays the right edge', () => {
    const source = readFileSync(ProductStylePath, 'utf8')

    expect(source).not.toContain(
      '.velar-compact-tool-row:hover:has(.velar-compact-tool-row-action-slot-overlay) .velar-compact-tool-row-count'
    )
    expect(source).not.toContain(
      '.velar-compact-tool-row:focus-within:has(.velar-compact-tool-row-action-slot-overlay) .velar-compact-tool-row-count'
    )
  })

  test('does not raise the whole tool activity group above the bottom composer dock', () => {
    const source = readFileSync(MessageBubbleStylePath, 'utf8')

    expect(source).not.toContain(
      ".toolActivityDisclosure:has(:global(.velar-compact-tool-row[data-overflowing='true']:hover))"
    )
    expect(source).not.toContain(
      ".toolActivityDisclosure:has(:global(.velar-compact-tool-row[data-overflowing='true']:focus-within))"
    )
  })

  test('keeps the detail bubble itself above nearby chrome without making it transparent', () => {
    const source = readFileSync(ProductStylePath, 'utf8')

    const detailBubbleRule = source.match(/\.velar-compact-tool-row-detail-bubble\s*\{[^}]+\}/)

    expect(detailBubbleRule?.[0]).toContain('z-index: 30')
    expect(detailBubbleRule?.[0]).toContain('background: var(--popover)')
    expect(detailBubbleRule?.[0]).not.toContain('background: rgba(255, 255, 255')
  })
})

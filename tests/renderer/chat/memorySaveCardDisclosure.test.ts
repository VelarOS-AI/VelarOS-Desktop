import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

const MemorySaveCardPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/components/chat/conversation/tools/MemorySaveCard.tsx'
)
const MemorySaveDisclosureTag = "<ToolActivityDisclosure label={t('chat.memoryCardTitle')}>"

describe('memory save card disclosure', () => {
  test('wraps saved-memory cards in the existing lightweight activity disclosure', () => {
    const source = readFileSync(MemorySaveCardPath, 'utf8')

    expect(source).toContain(
      "import { ToolActivityDisclosure } from '@components/chat/conversation/tools/MessageToolActivity'"
    )
    expect(source).toContain(MemorySaveDisclosureTag)
    expect(source).toContain('</ToolActivityDisclosure>')
  })

  test('keeps deleted cards from leaving an empty disclosure shell behind', () => {
    const source = readFileSync(MemorySaveCardPath, 'utf8')
    const deletedGuardIndex = source.indexOf('if (isDeleted) return null')
    const disclosureIndex = source.indexOf(MemorySaveDisclosureTag)

    expect(deletedGuardIndex).toBeGreaterThan(-1)
    expect(disclosureIndex).toBeGreaterThan(-1)
    expect(deletedGuardIndex).toBeLessThan(disclosureIndex)
  })
})

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

const SourcePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/components/settings/model/ModelSettingsSection.tsx'
)

describe('ModelSettingsSection structure', () => {
  test('renders embedding settings as their own group before auxiliary settings', () => {
    const source = readFileSync(SourcePath, 'utf8')

    expect(source).toContain('<EmbeddingModelSettingsCard')
    expect(source.indexOf('<EmbeddingModelSettingsCard')).toBeLessThan(
      source.indexOf('<AuxiliaryModelSettingsCard')
    )
    expect(source).not.toContain('<EmbeddingModelSettingsRows')
  })
})

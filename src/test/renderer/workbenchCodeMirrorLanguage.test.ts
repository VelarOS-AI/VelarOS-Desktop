import { describe, expect, test } from 'bun:test'

import { resolveWorkbenchCodeMirrorLanguage } from '../../renderer/src/features/workbench/models/editor/workbenchCodeMirrorLanguage'

describe('resolveWorkbenchCodeMirrorLanguage', () => {
  for (const extension of ['js', 'mjs', 'cjs']) {
    test(`uses builtin JavaScript syntax support for .${extension} files`, () => {
      const support = resolveWorkbenchCodeMirrorLanguage(`src/big.${extension}`, 'text')

      expect(support.mode).toBe('builtin')
      expect(support.plugin).toBeNull()
    })
  }
})

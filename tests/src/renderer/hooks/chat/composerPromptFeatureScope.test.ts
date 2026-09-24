import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { normalizeDesktopPromptFeatures } from '@shared/capabilities/DesktopPromptFeatures'

void describe('composer prompt feature catalog', () => {
  void test('strips retired capability entries from stored sessions', () => {
    for (const retired of ['computer-use', 'office', 'office-document', 'office-pdf-edit']) {
      assert.equal(normalizeDesktopPromptFeatures([retired]).includes(retired), false)
    }
  })
})

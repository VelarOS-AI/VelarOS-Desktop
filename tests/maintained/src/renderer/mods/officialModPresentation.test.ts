import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { DesktopOfficialModIds } from '../../../../../src/mods/identityCatalog'
import { translateMessage } from '../../../../../src/renderer/src/i18n/core/i18n.shared'
import { resolveModPresentation } from '../../../../../src/renderer/src/pages/officialModPresentation'

void describe('official Mod presentation localization', () => {
  void test('covers every official Mod in both supported locales', () => {
    for (const id of DesktopOfficialModIds) {
      const input = { id, displayName: id, description: '' }
      const zhCN = resolveModPresentation(input, (key, params) =>
        translateMessage('zh-CN', key, params)
      )
      const enUS = resolveModPresentation(input, (key, params) =>
        translateMessage('en-US', key, params)
      )

      assert.notEqual(zhCN.title, id)
      assert.notEqual(enUS.title, id)
      assert.ok(zhCN.description)
      assert.ok(enUS.description)
    }
  })

  void test('keeps external Mod manifest copy unchanged', () => {
    const presentation = resolveModPresentation(
      {
        id: 'acme.notes',
        displayName: 'Acme Notes',
        description: 'Manifest-authored description.',
      },
      (key, params) => translateMessage('zh-CN', key, params)
    )

    assert.deepEqual(presentation, {
      title: 'Acme Notes',
      description: 'Manifest-authored description.',
    })
  })
})

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { mock } from 'bun:test'

let locale = 'en-US'
void mock.module('electron', () => ({ app: { getLocale: () => locale } }))
const { buildConfigLoadFailureDialog } = await import('@main/domain/rules/StartupDialogCopy')

void test('invalid configuration startup feedback includes the preserved file and failure reason in both locales', () => {
  for (locale of ['en-US', 'zh-CN']) {
    const copy = buildConfigLoadFailureDialog('D:/config/settings.json', 'Invalid JSON')
    assert.ok(copy.title)
    assert.ok(copy.detail.includes('D:/config/settings.json'))
    assert.ok(copy.detail.includes('Invalid JSON'))
    assert.match(
      copy.detail,
      locale === 'zh-CN'
        ? /已有配置不会重置为默认值/
        : /Existing settings are not reset to defaults/
    )
  }
})

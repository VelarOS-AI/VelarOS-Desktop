import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveAllowedExternalUrl } from '../../../../../src/main/platform/domain/rules/WindowPolicy'

void describe('external open protocol policy', () => {
  void test('allows only web and mail protocols', () => {
    assert.equal(resolveAllowedExternalUrl('https://example.com/a'), 'https://example.com/a')
    assert.equal(resolveAllowedExternalUrl('http://127.0.0.1:3000/'), 'http://127.0.0.1:3000/')
    assert.equal(resolveAllowedExternalUrl('mailto:a@example.com'), 'mailto:a@example.com')
  })

  void test('rejects OS handler protocols and unparsable input', () => {
    for (const rawUrl of [
      'file:///etc/passwd',
      'smb://attacker/share',
      'ms-msdt:/id PCWDiagnostic',
      'search-ms:query=x&crumb=location:\\\\attacker\\share',
      'javascript:alert(1)',
      'x-apple-helpbook://any',
      'not a url',
      '',
    ]) {
      assert.equal(resolveAllowedExternalUrl(rawUrl), null, rawUrl)
    }
  })
})

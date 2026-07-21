import assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildBrowserLoginDetectionScript } from '../../../../packages/core/src/utils/BrowserLoginDetection'

void test('recognizes passkey and human verification pages as blocking login states', () => {
  const script = buildBrowserLoginDetectionScript()

  assert.match(script, /passkey-text/u)
  assert.match(script, /human-challenge-text/u)
  assert.match(script, /complete\\s\+sign-in\\s\+using/u)
  assert.match(script, /verify\\s\+you\\s\+are\\s\+human/u)
  assert.match(script, /signals\.includes\('passkey-text'\)/u)
  assert.match(script, /signals\.includes\('human-challenge-text'\)/u)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { deriveChatBrowserSiteUrls } from '@/features/browser/hooks/chatBrowserWorkspaceDerived'
import {
  areBrowserSiteUrlsEquivalent,
  getBrowserSiteKey,
  normalizeBrowserWorkspaceUrls,
} from '@/utils/workspace/browserAddress.utils'

void test('browser workspace lists retain distinct file paths and ignore only fragments and queries', () => {
  const upper = 'file:///tmp/Report.html'
  const lower = 'file:///tmp/report.html'
  assert.notEqual(getBrowserSiteKey(upper), getBrowserSiteKey(lower))
  assert.equal(areBrowserSiteUrlsEquivalent(upper, lower), false)
  assert.deepEqual(normalizeBrowserWorkspaceUrls([upper, lower, `${upper}#section`]), [
    upper,
    lower,
  ])
  assert.deepEqual(deriveChatBrowserSiteUrls(null, [upper, lower, `${lower}?preview=1`]), [
    upper,
    lower,
  ])
  assert.equal(
    areBrowserSiteUrlsEquivalent('https://EXAMPLE.com/one', 'https://example.com/two'),
    true
  )
})

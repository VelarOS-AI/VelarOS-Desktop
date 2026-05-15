import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { rendererBuildCsp, rendererDevCsp } from '../../../../dev/electron-vite/rendererCsp'

test('renderer CSP allows sandboxed widget previews', () => {
  for (const csp of [rendererDevCsp, rendererBuildCsp]) {
    assert.match(csp, /frame-src[^;]*blob:/)
    assert.match(csp, /script-src[^;]*'unsafe-inline'/)
    assert.match(csp, /script-src[^;]*https:\/\/esm\.sh/)
    assert.match(csp, /script-src[^;]*https:\/\/cdn\.jsdelivr\.net/)
    assert.match(csp, /script-src[^;]*https:\/\/unpkg\.com/)
    assert.match(csp, /script-src[^;]*https:\/\/cdnjs\.cloudflare\.com/)
    assert.match(csp, /style-src[^;]*https:\/\/cdn\.jsdelivr\.net/)
    assert.match(csp, /connect-src[^;]*https:\/\/esm\.sh/)
  }
})

/**
 * @test-meta
 * title: Electron main runtime dependencies
 * summary: Main process: verifies externalized main-bundle runtime packages resolve from the app root.
 * area: main
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

import { test } from 'bun:test'

test('Electron main bundle can resolve workspace text encoding runtime dependency', () => {
  const requireFromElectronMainBundle = createRequire(resolve(process.cwd(), 'out/main/index.js'))

  assert.match(requireFromElectronMainBundle.resolve('iconv-lite'), /iconv-lite/)
})

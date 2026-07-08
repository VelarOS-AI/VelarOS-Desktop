import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

import { resolveGlobalMessageToasterLayout } from '../../src/renderer/src/contexts/globalMessageToasterLayout.ts'

const repoRoot = join(import.meta.dirname, '../..')

function readRepoFile(path) {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('bottom-right global messages use right and bottom offsets', () => {
  const layout = resolveGlobalMessageToasterLayout('bottom-right')

  assert.equal(layout.position, 'bottom-right')
  assert.deepEqual(layout.offset, {
    right: 16,
    bottom: 16,
  })
  assert.deepEqual(layout.mobileOffset, {
    right: 12,
    bottom: 12,
    left: 12,
  })
})

test('default global messages keep the topbar-aware top-right placement', () => {
  const layout = resolveGlobalMessageToasterLayout('top-right')

  assert.equal(layout.position, 'top-right')
  assert.deepEqual(layout.offset, {
    top: 'calc(var(--velar-topbar-height, 44px) + 8px)',
    right: 16,
  })
  assert.deepEqual(layout.mobileOffset, {
    top: 'calc(var(--velar-topbar-height, 44px) + 8px)',
    right: 12,
    left: 12,
  })
})

test('workbench routes request bottom-right global messages', () => {
  const source = readRepoFile('src/renderer/src/App.tsx')

  assert.match(source, /<GlobalMessageProvider\s+semanticIconColors=\{false\}\s+position="bottom-right">/u)
  assert.match(source, /position=\{page === 'workbench' \? 'bottom-right' : 'top-right'\}/u)
})

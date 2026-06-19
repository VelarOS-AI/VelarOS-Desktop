/**
 * @test-meta
 * title: HTML Artifact package security
 * summary: packages · Shared bridge helpers reject unsafe external URLs before host handoff.
 * area: packages
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { normalizeHtmlArtifactExternalUrl } from '@velaros/html-artifacts'

test('external URL normalizer allows only explicit web URLs by default', () => {
  assert.equal(normalizeHtmlArtifactExternalUrl('https://example.com/path?q=1'), 'https://example.com/path?q=1')
  assert.equal(normalizeHtmlArtifactExternalUrl(' http://localhost:5173/demo '), 'http://localhost:5173/demo')
  assert.equal(normalizeHtmlArtifactExternalUrl('mailto:user@example.com'), null)
  assert.equal(normalizeHtmlArtifactExternalUrl('/relative/path'), null)
  assert.equal(normalizeHtmlArtifactExternalUrl('javascript:alert(1)'), null)
  assert.equal(normalizeHtmlArtifactExternalUrl('data:text/html,<script>alert(1)</script>'), null)
  assert.equal(normalizeHtmlArtifactExternalUrl('file:///Users/mac/secrets.txt'), null)
})

test('external URL normalizer supports host-provided protocol allowlists', () => {
  assert.equal(
    normalizeHtmlArtifactExternalUrl('mailto:user@example.com', { allowedProtocols: ['mailto:'] }),
    'mailto:user@example.com'
  )
  assert.equal(
    normalizeHtmlArtifactExternalUrl('https://example.com', { allowedProtocols: ['mailto:'] }),
    null
  )
})

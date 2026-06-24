/**
 * @test-meta
 * title: HTML Artifact 源码高亮 token
 * summary: 渲染层 · HTML Artifact：验证 style/script 内容不会被当作普通文本。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  tokenizeHtmlArtifactSource,
  type HtmlArtifactCodeTokenKind,
} from '../../../renderer/src/components/chat/conversation/artifacts/htmlArtifactCodeTokenizer'

function tokenKinds(source: string): HtmlArtifactCodeTokenKind[] {
  return tokenizeHtmlArtifactSource(source).map((token) => token.kind)
}

test('html artifact tokenizer highlights css inside style tags', () => {
  const kinds = tokenKinds(`<style>
    .card { color: #fff; padding: 12px; }
  </style>`)

  assert.ok(kinds.includes('StyleSelector'))
  assert.ok(kinds.includes('StyleProperty'))
  assert.ok(kinds.includes('StyleValue'))
  assert.ok(kinds.includes('CodePunctuation'))
})

test('html artifact tokenizer highlights javascript inside script tags', () => {
  const kinds = tokenKinds(`<script>
    const title = "VelarOS";
    if (title) console.log(title);
  </script>`)

  assert.ok(kinds.includes('ScriptKeyword'))
  assert.ok(kinds.includes('ScriptString'))
  assert.ok(kinds.includes('CodePunctuation'))
})

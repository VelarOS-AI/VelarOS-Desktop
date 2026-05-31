/**
 * @test-meta
 * title: 块展示工具函数
 * summary: 渲染层 · 工具函数工具函数：块展示的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  getMarkdownBlockPresentation,
  isSinglePathLikeMarkdownBlock,
} from '../../../renderer/src/utils/markdown/markdownBlockPresentation.utils'

test('markdown block presentation routes text paths away from code rendering', () => {
  assert.equal(
    getMarkdownBlockPresentation({
      language: 'text',
      code: '~/.../sessions/session-bf873a49ec3e/love_confession.mp4',
    }),
    'path'
  )
  assert.equal(isSinglePathLikeMarkdownBlock('/Users/mac/Desktop/love_confession.html'), true)
  assert.equal(isSinglePathLikeMarkdownBlock('/Users/mac/My Videos/love confession.mp4'), true)
  assert.equal(
    isSinglePathLikeMarkdownBlock('open /Users/mac/My Videos/love confession.mp4'),
    false
  )
})

test('markdown block presentation keeps explicit code languages on code rendering', () => {
  assert.equal(
    getMarkdownBlockPresentation({
      language: 'tsx',
      code: 'const label = "VelarOS";',
    }),
    'code'
  )
  assert.equal(
    getMarkdownBlockPresentation({
      language: 'json',
      code: '{ "ok": true }',
    }),
    'code'
  )
})

test('markdown block presentation treats plain language fences as plain text', () => {
  assert.equal(
    getMarkdownBlockPresentation({
      language: 'plain',
      code: 'Video saved and revealed in Finder.',
    }),
    'plain'
  )
})

test('markdown block presentation detects unlabeled code conservatively', () => {
  assert.equal(
    getMarkdownBlockPresentation({
      code: 'function greet() {\n  return "hi";\n}',
    }),
    'code'
  )
  assert.equal(
    getMarkdownBlockPresentation({
      code: 'Video saved and revealed in Finder.',
    }),
    'plain'
  )
})

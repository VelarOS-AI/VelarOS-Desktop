/**
 * @test-meta
 * title: 编辑器悬停高亮
 * summary: 渲染层 · 功能：验证 workbench 编辑器 hover 文本语义着色。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveWorkbenchHoverDisplayPartStyle,
  tokenizeWorkbenchEditorHoverPlainText,
  workbenchHoverDisplayPartNeedsSubTokenization,
} from '../../../../renderer/src/features/workbench/models/editor/workbenchEditorHoverHighlight'

test('workbench hover highlight colors quick info plain text', () => {
  const tokens = tokenizeWorkbenchEditorHoverPlainText('(property) updatedAt: string')

  assert.equal(tokens.some((token) => token.style === 'keyword' && token.text === '(property)'), true)
  assert.equal(tokens.some((token) => token.style === 'name' && token.text === 'updatedAt'), true)
  assert.equal(tokens.some((token) => token.style === 'type' && token.text === 'string'), true)
})

test('workbench hover highlight colors declaration quick info', () => {
  const tokens = tokenizeWorkbenchEditorHoverPlainText('const response: Response')

  assert.equal(tokens.some((token) => token.style === 'keyword' && token.text === 'const'), true)
  assert.equal(tokens.some((token) => token.style === 'name' && token.text === 'response'), true)
  assert.equal(tokens.some((token) => token.style === 'type' && token.text === 'Response'), true)
})

test('workbench hover highlight colors location tags', () => {
  const tokens = tokenizeWorkbenchEditorHoverPlainText('updatedAt: at(-1, 15)')

  assert.equal(tokens.some((token) => token.style === 'name' && token.text === 'updatedAt'), true)
  assert.equal(tokens.some((token) => token.style === 'name' && token.text === 'at'), true)
  assert.equal(tokens.some((token) => token.style === 'number' && token.text === '-1'), true)
  assert.equal(tokens.some((token) => token.style === 'number' && token.text === '15'), true)
})

test('workbench hover highlight colors declaration snippets', () => {
  const tokens = tokenizeWorkbenchEditorHoverPlainText('const response: Response')

  assert.equal(tokens.some((token) => token.style === 'keyword' && token.text === 'const'), true)
  assert.equal(tokens.some((token) => token.style === 'name' && token.text === 'response'), true)
  assert.equal(tokens.some((token) => token.style === 'type' && token.text === 'Response'), true)
})

test('workbench hover display part kinds map to editor styles', () => {
  assert.equal(resolveWorkbenchHoverDisplayPartStyle('keyword'), 'keyword')
  assert.equal(resolveWorkbenchHoverDisplayPartStyle('className'), 'type')
  assert.equal(resolveWorkbenchHoverDisplayPartStyle('propertyName'), 'name')
  assert.equal(resolveWorkbenchHoverDisplayPartStyle('functionName'), 'function')
  assert.equal(resolveWorkbenchHoverDisplayPartStyle('numericLiteral'), 'number')
  assert.equal(resolveWorkbenchHoverDisplayPartStyle('text', 'Response'), 'type')
})

test('workbench hover display parts color modifiers and primitive types', () => {
  assert.equal(resolveWorkbenchHoverDisplayPartStyle('text', '(property)'), 'keyword')
  assert.equal(resolveWorkbenchHoverDisplayPartStyle('text', '(method)'), 'keyword')
  assert.equal(resolveWorkbenchHoverDisplayPartStyle('keyword', 'string'), 'type')
  assert.equal(resolveWorkbenchHoverDisplayPartStyle('keyword', 'number'), 'type')
  assert.equal(resolveWorkbenchHoverDisplayPartStyle('keyword', 'undefined'), 'type')
  assert.equal(resolveWorkbenchHoverDisplayPartStyle('propertyName', 'size'), 'name')
  assert.equal(resolveWorkbenchHoverDisplayPartStyle('punctuation', '?'), 'punctuation')
})

test('workbench hover highlight tokenizes optional property signatures', () => {
  const tokens = tokenizeWorkbenchEditorHoverPlainText('(property) size?: string | number | undefined')

  assert.equal(tokens.some((token) => token.style === 'keyword' && token.text === '(property)'), true)
  assert.equal(tokens.some((token) => token.style === 'name' && token.text === 'size'), true)
  assert.equal(tokens.some((token) => token.style === 'punctuation' && token.text.includes('?')), true)
  assert.equal(tokens.some((token) => token.style === 'type' && token.text === 'string'), true)
  assert.equal(tokens.some((token) => token.style === 'type' && token.text === 'number'), true)
  assert.equal(tokens.some((token) => token.style === 'type' && token.text === 'undefined'), true)
})

test('workbench hover highlight tokenizes complex object type declarations', () => {
  const tokens = tokenizeWorkbenchEditorHoverPlainText(
    'const workspace: { id: string; risk: "low" | "watch" | "at-risk"; status: "backlog" | "ready" }'
  )

  assert.equal(tokens.some((token) => token.style === 'keyword' && token.text === 'const'), true)
  assert.equal(tokens.some((token) => token.style === 'name' && token.text === 'workspace'), true)
  assert.equal(tokens.some((token) => token.style === 'name' && token.text === 'id'), true)
  assert.equal(tokens.some((token) => token.style === 'name' && token.text === 'risk'), true)
  assert.equal(tokens.some((token) => token.style === 'name' && token.text === 'status'), true)
  assert.equal(tokens.some((token) => token.style === 'type' && token.text === 'string'), true)
  assert.equal(tokens.some((token) => token.style === 'string' && token.text === '"low"'), true)
  assert.equal(tokens.some((token) => token.style === 'string' && token.text === '"watch"'), true)
  assert.equal(tokens.some((token) => token.style === 'string' && token.text === '"at-risk"'), true)
  assert.equal(tokens.some((token) => token.style === 'string' && token.text === '"backlog"'), true)
  assert.equal(tokens.some((token) => token.style === 'string' && token.text === '"ready"'), true)
  assert.equal(tokens.some((token) => token.style === 'punctuation' && token.text === '|'), true)
})

test('workbench hover display parts sub-tokenize plain text chunks', () => {
  assert.equal(workbenchHoverDisplayPartNeedsSubTokenization('text', 'const workspace: {'), true)
  assert.equal(workbenchHoverDisplayPartNeedsSubTokenization('text', ' id: string; '), true)
  assert.equal(workbenchHoverDisplayPartNeedsSubTokenization('text', 'risk: "low" | "watch"'), true)
  assert.equal(workbenchHoverDisplayPartNeedsSubTokenization('text', 'string'), false)
  assert.equal(workbenchHoverDisplayPartNeedsSubTokenization('text', '(property)'), false)
  assert.equal(workbenchHoverDisplayPartNeedsSubTokenization('text', 'Response'), false)
  assert.equal(workbenchHoverDisplayPartNeedsSubTokenization('propertyName', 'id'), false)
  assert.equal(workbenchHoverDisplayPartNeedsSubTokenization('stringLiteral', '"low"'), false)
  assert.equal(workbenchHoverDisplayPartNeedsSubTokenization('keyword', 'const'), false)
})

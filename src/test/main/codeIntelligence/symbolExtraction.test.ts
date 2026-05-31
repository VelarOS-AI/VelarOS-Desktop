/**
 * @test-meta
 * title: 提取
 * summary: 主进程 · 代码智能代码智能：提取的符号、图谱与并发解析。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  extractDeclaredSymbolNames,
  extractIdentifierAtPosition,
} from '../../../main/codeIntelligence/codegraph/symbolExtraction'

test('extractDeclaredSymbolNames collects exported functions', () => {
  const names = extractDeclaredSymbolNames(`
export function greet(name: string): string {
  return name
}

export function unusedHelper(): number {
  return 42
}
`)
  assert.deepEqual(names.sort(), ['greet', 'unusedHelper'])
})

test('extractIdentifierAtPosition resolves cursor token', () => {
  const content = 'const value = greet(name)'
  assert.equal(extractIdentifierAtPosition(content, 1, 19), 'greet')
  assert.equal(extractIdentifierAtPosition(content, 1, 14), 'value')
})

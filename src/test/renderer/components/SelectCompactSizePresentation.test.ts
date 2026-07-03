/**
 * @test-meta
 * title: Compact select presentation
 * summary: 渲染层 · UI Select：xs 尺寸会同步收紧 trigger 与下拉菜单，而不是只缩触发器。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const WorkspaceRoot = resolve(TestDir, '../../../..')
const SelectSourcePath = resolve(WorkspaceRoot, 'packages/ui/src/primitives/forms/Select.tsx')
const SelectStylesPath = resolve(WorkspaceRoot, 'packages/ui/src/styles/components/primitives/select.css')
const DefaultEditorSelectRowPath = resolve(
  WorkspaceRoot,
  'src/renderer/src/components/business/system/DefaultEditorSelectRow.tsx'
)

function readSelectSource(): string {
  return readFileSync(SelectSourcePath, 'utf8')
}

function readSelectStyles(): string {
  return readFileSync(SelectStylesPath, 'utf8')
}

function readDefaultEditorSelectRow(): string {
  return readFileSync(DefaultEditorSelectRowPath, 'utf8')
}

function readRule(styles: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = styles.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `expected ${selector} rule to exist`)

  return match.groups.body
}

test('Select exposes an xs size that marks the menu content for compact styling', () => {
  const source = readSelectSource()

  assert.match(source, /xs:\s*'velar-select-size-xs'/u)
  assert.match(source, /const resolvedSize = size \?\? 'default'/u)
  assert.match(source, /data-size=\{resolvedSize\}/u)
})

test('Select xs size keeps the trigger and menu rows visually compact', () => {
  const styles = readSelectStyles()
  const triggerRule = readRule(styles, '.velar-select-size-xs')
  const contentRule = readRule(styles, `.velar-select-content[data-size='xs']`)
  const itemRule = readRule(styles, `.velar-select-content[data-size='xs'] .velar-select-item`)
  const triggerIconRule = readRule(styles, `.velar-select-size-xs .velar-select-trigger-icon img`)

  assert.match(triggerRule, /height:\s*var\(--ui-control-height-xs\)/u)
  assert.match(triggerRule, /padding-inline:\s*11px/u)
  assert.match(triggerRule, /font-size:\s*var\(--ui-font-body-sm\)/u)
  assert.match(contentRule, /padding:\s*4px/u)
  assert.match(itemRule, /min-height:\s*30px/u)
  assert.match(itemRule, /padding-block:\s*5px/u)
  assert.match(itemRule, /font-size:\s*var\(--ui-font-body-sm\)/u)
  assert.match(triggerIconRule, /width:\s*16px/u)
  assert.match(triggerIconRule, /height:\s*16px/u)
})

test('default editor setting row opts into the compact select size', () => {
  const source = readDefaultEditorSelectRow()

  assert.match(source, /size="xs"/u)
})

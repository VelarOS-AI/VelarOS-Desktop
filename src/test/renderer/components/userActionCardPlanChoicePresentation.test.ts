/**
 * @test-meta
 * title: 用户动作卡计划选择展示
 * summary: 渲染层 · 计划确认卡使用 Codex 式选项行，而不是右侧小图标按钮。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererRoot, path), 'utf8')
}

function readRule(styles: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = styles.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `expected ${selector} rule to exist`)

  return match.groups.body
}

test('plan confirmation cards render actions as numbered choice rows', () => {
  const source = readRendererFile('components/chat/conversation/tools/UserActionCard.tsx')
  const styles = readRendererFile(
    'styles/components/chat/conversation/tools/UserActionCard.module.css'
  )
  const choiceListRule = readRule(styles, '.choiceActionList')
  const choiceButtonRule = readRule(styles, '.choiceActionButton')
  const choiceIndexRule = readRule(styles, '.choiceActionIndex')

  assert.match(source, /isPlanChoiceCard/u)
  assert.match(source, /renderChoiceActions/u)
  assert.match(source, /'choiceActionButton'/u)
  assert.match(choiceListRule, /display:\s*grid/u)
  assert.match(choiceButtonRule, /grid-template-columns:\s*auto minmax\(0,\s*1fr\)/u)
  assert.match(choiceButtonRule, /text-align:\s*left/u)
  assert.match(choiceIndexRule, /border-radius:\s*999px/u)
})

/**
 * @test-meta
 * title: 确认卡展示样式
 * summary: 渲染层 · 聊天：验证系统工具安装确认卡使用中性灰底和统一文字按钮。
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

test('system tool install confirmation uses two-row neutral approval layout', () => {
  const source = readRendererFile('components/chat/conversation/cards/ChatConfirmationCard.tsx')
  const styles = readRendererFile(
    'styles/components/chat/conversation/cards/ChatConfirmationCard.module.css'
  )
  const installRootRule = readRule(styles, '.installRoot:global(.velar-action-card)')
  const installDetailRule = readRule(styles, '.installDetailRow')
  const installIconRule = readRule(styles, '.installIcon:global(.velar-action-card-icon)')
  const installCommandRule = readRule(styles, '.installCommand')
  const rejectRule = readRule(styles, '.reject')
  const approveRule = readRule(styles, '.approve')
  const rejectTextRule = readRule(styles, '.actions .reject:global(.velar-button)')
  const approveTextRule = readRule(styles, '.actions .approve:global(.velar-button)')

  assert.match(source, /<ActionCard/u)
  assert.match(source, /WrenchIcon/u)
  assert.match(source, /styles\.installIcon/u)
  assert.doesNotMatch(source, /styles\.installHeaderRow/u)
  assert.doesNotMatch(source, /styles\.installSubtitle/u)
  assert.doesNotMatch(source, /styles\.installMetaGrid/u)
  assert.doesNotMatch(source, /systemToolInstall\.tool/u)
  assert.doesNotMatch(source, /systemToolInstall\.missingCommand/u)
  assert.doesNotMatch(source, /installDetail\.notes/u)
  assert.match(source, /styles\.installTitleLine/u)
  assert.match(source, /styles\.installDetailRow/u)
  assert.match(source, /t\('common\.approve'\)/u)
  assert.doesNotMatch(source, /systemToolInstall\.approveAndInstall/u)
  assert.match(installRootRule, /border:\s*0/u)
  assert.match(installRootRule, /background:\s*var\(--surface-interaction-card\)/u)
  assert.doesNotMatch(installRootRule, /status-green/u)
  assert.doesNotMatch(installRootRule, /align-items:\s*flex-start/u)
  assert.doesNotMatch(styles, /\.installRoot :global\(\.velar-action-card-body\)/u)
  assert.doesNotMatch(styles, /\.installRoot :global\(\.velar-action-card-content\)/u)
  assert.match(installDetailRule, /display:\s*flex/u)
  assert.doesNotMatch(installIconRule, /status-green/u)
  assert.match(installIconRule, /color:\s*var\(--status-blue\)/u)
  assert.match(installIconRule, /align-self:\s*center/u)
  assert.doesNotMatch(installCommandRule, /status-green/u)
  assert.match(installCommandRule, /background:\s*transparent/u)
  assert.match(installCommandRule, /padding:\s*0/u)
  assert.equal(rejectRule.replace(/\s+/gu, ' ').trim(), approveRule.replace(/\s+/gu, ' ').trim())
  assert.match(rejectTextRule, /color:\s*var\(--status-red\)/u)
  assert.match(approveTextRule, /color:\s*var\(--status-green\)/u)
})

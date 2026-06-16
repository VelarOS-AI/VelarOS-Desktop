/**
 * @test-meta
 * title: 用户动作卡预检展示
 * summary: 渲染层 · 计划/目标预检卡使用语义图标和明确按钮。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { enUSMessages } from '../../../renderer/src/i18n/messages/en-US'
import { zhCNMessages } from '../../../renderer/src/i18n/messages/zh-CN'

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

test('plan and goal preflight cards declare their mode icons', () => {
  const planPreflight = readRendererFile('hooks/chat/composer/usePlanModePreflight.ts')
  const goalPreflight = readRendererFile('hooks/chat/composer/useGoalModePreflight.ts')
  const userActionCard = readRendererFile('components/chat/conversation/tools/UserActionCard.tsx')

  assert.match(planPreflight, /icon:\s*'plan'/u)
  assert.match(goalPreflight, /icon:\s*'target'/u)
  assert.match(userActionCard, /ListChecksIcon/u)
  assert.match(userActionCard, /TargetIcon/u)
})

test('preflight action copy uses confirm and cancel labels', () => {
  assert.equal(zhCNMessages.chat.planModePreflightEnable, '确认')
  assert.equal(zhCNMessages.chat.planModePreflightCancel, '取消')
  assert.equal(zhCNMessages.chat.goalModePreflightEnable, '确认')
  assert.equal(zhCNMessages.chat.goalModePreflightCancel, '取消')
  assert.equal(enUSMessages.chat.planModePreflightEnable, 'Confirm')
  assert.equal(enUSMessages.chat.goalModePreflightEnable, 'Confirm')
})

test('user action card renders text actions as visible icon buttons', () => {
  const source = readRendererFile('components/chat/conversation/tools/UserActionCard.tsx')
  const styles = readRendererFile(
    'styles/components/chat/conversation/tools/UserActionCard.module.css'
  )
  const iconRule = readRule(styles, '.cardIcon:global(.velar-action-card-icon)')
  const buttonRule = readRule(styles, '.actionTextButton')
  const buttonIconRule = readRule(styles, '.actionTextButtonIcon')

  assert.match(source, /styles\.actionTextButtonIcon/u)
  assert.match(iconRule, /align-self:\s*center/u)
  assert.match(buttonRule, /border:/u)
  assert.match(buttonRule, /background:/u)
  assert.match(buttonRule, /gap:/u)
  assert.match(buttonIconRule, /display:\s*inline-flex/u)
})

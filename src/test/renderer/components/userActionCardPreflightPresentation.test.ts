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

test('preflight card icons and actions use compact semantic icon styling', () => {
  const source = readRendererFile('components/chat/conversation/tools/UserActionCard.tsx')
  const styles = readRendererFile(
    'styles/components/chat/conversation/tools/UserActionCard.module.css'
  )
  const planIconRule = readRule(styles, '.cardIconPlan:global(.velar-action-card-icon)')
  const targetIconRule = readRule(styles, '.cardIconTarget:global(.velar-action-card-icon)')
  const preflightButtonRule = readRule(
    styles,
    '.preflightActionButton:global(.velar-action-card-action-button)'
  )
  const rejectButtonRule = readRule(
    styles,
    '.preflightActionButtonReject:global(.velar-action-card-action-button)'
  )

  assert.match(source, /isModePreflightCard/u)
  assert.match(source, /'preflightActionButton'/u)
  assert.match(source, /'preflightActionButtonReject'/u)
  assert.match(planIconRule, /background:\s*var\(--status-green-soft\)/u)
  assert.match(planIconRule, /color:\s*var\(--status-green\)/u)
  assert.match(targetIconRule, /background:\s*var\(--status-red-soft\)/u)
  assert.match(targetIconRule, /color:\s*var\(--status-red\)/u)
  assert.match(preflightButtonRule, /color:\s*var\(--status-green\)/u)
  assert.match(preflightButtonRule, /border-color:\s*transparent/u)
  assert.match(rejectButtonRule, /color:\s*var\(--status-red\)/u)
})

test('model generated text action buttons are chromeless', () => {
  const styles = readRendererFile(
    'styles/components/chat/conversation/tools/UserActionCard.module.css'
  )
  // 2026-07 起 .actionTextButton 与 .skipTextButton 合并声明,规则头随之更新。
  const actionTextButtonRule = readRule(styles, '.actionTextButton,\n.skipTextButton')
  const actionTextButtonHoverRule = readRule(
    styles,
    '.actionTextButton:global(.velar-button):hover:not(:disabled),\n.actionTextButton:global(.velar-button):focus-visible'
  )

  assert.match(actionTextButtonRule, /border:\s*0/u)
  assert.match(actionTextButtonRule, /background:\s*transparent/u)
  assert.match(actionTextButtonRule, /box-shadow:\s*none/u)
  assert.match(actionTextButtonHoverRule, /background:\s*transparent/u)
})

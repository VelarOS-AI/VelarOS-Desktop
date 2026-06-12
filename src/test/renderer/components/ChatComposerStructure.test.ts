/**
 * @test-meta
 * title: 聊天组合器结构
 * summary: 渲染层 · 聊天输入框：验证组合器按 FunctionBar/InputCore/ActionRow 拆分，并把模型选择放在底条右侧。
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

test('chat input renders through the three composer shell components', () => {
  const source = readRendererFile('components/chat/composer/ChatInput.tsx')

  assert.match(source, /ChatInputFunctionBar/u)
  assert.match(source, /ChatInputCore/u)
  assert.match(source, /ChatInputActionRow/u)
  assert.match(source, /<ChatInputFunctionBar/u)
  assert.match(source, /<ChatInputCore/u)
  assert.match(source, /<ChatInputActionRow/u)
})

test('action row owns plan and goal shortcuts while function bar stays chip-only', () => {
  const chatInput = readRendererFile('components/chat/composer/ChatInput.tsx')
  const functionBar = readRendererFile('components/chat/composer/ChatInputFunctionBar.tsx')
  const toolbarLeading = readRendererFile('components/chat/composer/ComposerToolbarLeading.tsx')
  const functionBarInvocation = chatInput.match(
    /<ChatInputFunctionBar(?<body>[\s\S]*?)\/>/u
  )?.groups?.body
  const toolbarLeadingInvocation = chatInput.match(
    /<ComposerToolbarLeading(?<body>[\s\S]*?)\/>/u
  )?.groups?.body

  assert.ok(functionBarInvocation)
  assert.ok(toolbarLeadingInvocation)
  assert.doesNotMatch(functionBar, /onPlanModeChange/u)
  assert.doesNotMatch(functionBar, /onGoalModeChange/u)
  assert.doesNotMatch(functionBar, /ListChecksIcon/u)
  assert.doesNotMatch(functionBar, /TargetIcon/u)
  assert.match(toolbarLeading, /onPlanModeChange/u)
  assert.match(toolbarLeading, /onGoalModeChange/u)
  assert.match(toolbarLeading, /ListChecksIcon/u)
  assert.match(toolbarLeading, /TargetIcon/u)
  assert.match(chatInput, /onPlanModeChange=\{handlePlanModeChange\}/u)
  assert.match(chatInput, /onGoalModeChange=\{onGoalModeChange\}/u)
  assert.doesNotMatch(functionBarInvocation, /onPlanModeChange=/u)
  assert.doesNotMatch(functionBarInvocation, /onGoalModeChange=/u)
  assert.match(toolbarLeadingInvocation, /onPlanModeChange=\{handlePlanModeChange\}/u)
  assert.match(toolbarLeadingInvocation, /onGoalModeChange=\{onGoalModeChange\}/u)
})

test('chat composer places model selection in the action row right side', () => {
  const source = readRendererFile('components/chat/composer/ChatComposer.tsx')
  const leftActions = source.match(
    /const leftActions = \((?<body>[\s\S]*?)\n {2}\)\n {2}const rightActions/u
  )?.groups?.body
  const rightActions = source.match(
    /const rightActions = \((?<body>[\s\S]*?)\n {2}\)\n\n {2}return/u
  )?.groups?.body

  assert.ok(leftActions)
  assert.ok(rightActions)
  assert.match(rightActions, /modelSelectorAction/u)
  assert.doesNotMatch(leftActions, /modelSelectorAction/u)
})

test('composer add menu primary surface stays capped at three slots', async () => {
  const { COMPOSER_PRIMARY_PANEL_SLOT_ORDER } = await import(
    '../../../renderer/src/components/chat/composer/composerPrimaryPanelOrder'
  )

  assert.equal(COMPOSER_PRIMARY_PANEL_SLOT_ORDER.length <= 3, true)
  assert.deepEqual([...COMPOSER_PRIMARY_PANEL_SLOT_ORDER], [
    'quick-prompts',
    'attachments',
    'skills',
  ])
})

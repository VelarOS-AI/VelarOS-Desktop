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

test('add menu owns plan and goal shortcuts while function bar stays chip-only', () => {
  const chatInput = readRendererFile('components/chat/composer/ChatInput.tsx')
  const functionBar = readRendererFile('components/chat/composer/ChatInputFunctionBar.tsx')
  const toolbarLeading = readRendererFile('components/chat/composer/ComposerToolbarLeading.tsx')
  const addMenuTypes = readRendererFile('components/chat/composer/addMenu/composerAddMenu.types.ts')
  const functionBarInvocation = chatInput.match(/<ChatInputFunctionBar(?<body>[\s\S]*?)\/>/u)
    ?.groups?.body
  const toolbarLeadingInvocation = chatInput.match(/<ComposerToolbarLeading(?<body>[\s\S]*?)\/>/u)
    ?.groups?.body

  assert.ok(functionBarInvocation)
  assert.ok(toolbarLeadingInvocation)
  assert.doesNotMatch(functionBar, /onPlanModeChange/u)
  assert.doesNotMatch(functionBar, /onGoalModeChange/u)
  assert.doesNotMatch(functionBar, /ListChecksIcon/u)
  assert.doesNotMatch(functionBar, /TargetIcon/u)
  assert.doesNotMatch(toolbarLeading, /onPlanModeChange/u)
  assert.doesNotMatch(toolbarLeading, /onGoalModeChange/u)
  assert.doesNotMatch(toolbarLeading, /ListChecksIcon/u)
  assert.doesNotMatch(toolbarLeading, /TargetIcon/u)
  assert.match(addMenuTypes, /planModeActive/u)
  assert.match(addMenuTypes, /goalModeActive/u)
  assert.doesNotMatch(functionBarInvocation, /onPlanModeChange=/u)
  assert.doesNotMatch(functionBarInvocation, /onGoalModeChange=/u)
  assert.doesNotMatch(toolbarLeadingInvocation, /onPlanModeChange=/u)
  assert.doesNotMatch(toolbarLeadingInvocation, /onGoalModeChange=/u)
})

test('chat composer places the combined model and run-profile selector in the action row left side', () => {
  const source = readRendererFile('components/chat/composer/ChatComposer.tsx')
  const combinedSelector = readRendererFile('components/chat/composer/ComposerModelRunSelector.tsx')
  const chatInputControl = source.match(
    /const chatInputControl: ChatInputControl = \{(?<body>[\s\S]*?)\n {2}\}/u
  )?.groups?.body
  const leftActions = chatInputControl?.match(/leftActions: \((?<body>[\s\S]*?)\n {6}\),/u)?.groups
    ?.body
  const rightActions = chatInputControl?.match(/rightActions: \((?<body>[\s\S]*?)\n {6}\),/u)
    ?.groups?.body
  const modelSubmenuItems = combinedSelector.match(
    /activeProviderOption\.models\.map\([\s\S]*?(?<body><BusinessCascadingMenuItem[\s\S]*?<\/BusinessCascadingMenuItem>)/u
  )?.groups?.body

  assert.ok(chatInputControl)
  assert.ok(leftActions)
  assert.ok(rightActions)
  assert.ok(modelSubmenuItems)
  assert.match(leftActions, /combinedModelRunSelectorAction/u)
  assert.doesNotMatch(rightActions, /combinedModelRunSelectorAction/u)
  assert.match(source, /<ComposerModelRunSelector/u)
  assert.match(combinedSelector, /runProfile/u)
  assert.match(combinedSelector, /pureChat/u)
  assert.match(combinedSelector, /modelSelector/u)
  assert.match(combinedSelector, /BusinessCascadingMenu/u)
  assert.match(combinedSelector, /composerRunProfile_/u)
  assert.match(combinedSelector, /composerPureChatMode/u)
  assert.match(combinedSelector, /composerModelSection/u)
  assert.match(combinedSelector, /modelSelector\.providers\.map/u)
  assert.match(combinedSelector, /activeProviderOption\.models\.map/u)
  assert.match(combinedSelector, /const visibleProvider = selectedProvider \?\? fallbackProvider/u)
  assert.match(combinedSelector, /const visibleModel =[\s\S]*resolveVisibleProviderModel/u)
  assert.match(combinedSelector, /getSelectedModelLabel\(visibleProvider, visibleModel\)/u)
  assert.match(combinedSelector, /const selectedModelDisplayLabel =[\s\S]*visibleProvider\.label/u)
  assert.match(
    combinedSelector,
    /title=\{`\$\{selectedModelDisplayLabel\} \/ \$\{selectedRunProfileLabel\}`\}/u
  )
  assert.match(
    combinedSelector,
    /className=\{styles\.composerModelRunSelectorModelLabel\}>\s*\{selectedModelDisplayLabel\}/u
  )
  assert.match(combinedSelector, /<CaretDownIcon size=\{12\}/u)
  assert.match(combinedSelector, /activeSubmenuId=\{activeProvider\}/u)
  assert.match(combinedSelector, /onCloseSubmenus=\{\(\) => setActiveProvider\(null\)\}/u)
  assert.match(combinedSelector, /useState<Nullable<string>>\(null\)/u)
  assert.doesNotMatch(combinedSelector, /activeSubmenuId=\{effectiveActiveProvider\}/u)
  assert.doesNotMatch(combinedSelector, /setActiveProvider\(fallbackActiveProvider\)/u)
  assert.doesNotMatch(combinedSelector, /selectedProvider\?\.value \?\? fallbackActiveProvider/u)
  assert.doesNotMatch(combinedSelector, /useState<Nullable<string>>\(\s*modelSelector\?\.provider/u)
  assert.doesNotMatch(modelSubmenuItems, /interaction="leaf"/u)
  assert.doesNotMatch(combinedSelector, /flattenModelOptions/u)
})

test('composer add menu primary surface owns content, plan, artifacts, goal, orchestration, plugins, and skills', async () => {
  const { COMPOSER_PRIMARY_PANEL_SLOT_ORDER } =
    await import('../../../renderer/src/components/chat/composer/composerPrimaryPanelOrder')

  assert.deepEqual(
    [...COMPOSER_PRIMARY_PANEL_SLOT_ORDER],
    [
      'quick-prompts',
      'attachments',
      'plan',
      'html-artifact',
      'goal',
      'orchestrator',
      'plugins',
      'skills',
    ]
  )
})

test('composer toolbar leading keeps only the add menu and custom left actions', () => {
  const toolbarLeading = readRendererFile('components/chat/composer/ComposerToolbarLeading.tsx')
  const chatInput = readRendererFile('components/chat/composer/ChatInput.tsx')
  const toolbarLeadingInvocation = chatInput.match(/<ComposerToolbarLeading(?<body>[\s\S]*?)\/>/u)
    ?.groups?.body

  assert.ok(toolbarLeadingInvocation)
  assert.doesNotMatch(toolbarLeading, /Select<RunProfileSelectionId>/u)
  assert.doesNotMatch(toolbarLeading, /composerRunModeOptions/u)
  assert.doesNotMatch(toolbarLeading, /composerRunProfile_/u)
  assert.doesNotMatch(toolbarLeading, /runProfile/u)
  assert.doesNotMatch(toolbarLeading, /aria-pressed=\{orchestratorModeActive\}/u)
  assert.doesNotMatch(toolbarLeading, /onClick=\{\(\) => onOrchestratorModeChange/u)
  assert.doesNotMatch(toolbarLeadingInvocation, /orchestratorMode=\{orchestratorModeSelection\}/u)
  assert.doesNotMatch(toolbarLeadingInvocation, /runProfile=/u)
})

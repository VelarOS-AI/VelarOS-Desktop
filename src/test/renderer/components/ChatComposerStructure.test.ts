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

test('chat input renders legacy chips in the input area and persistent execution chips in the action row', () => {
  const source = readRendererFile('components/chat/composer/ChatInput.tsx')
  const inputCore = readRendererFile('components/chat/composer/ChatInputCore.tsx')
  const toolbarLeading = readRendererFile('components/chat/composer/ComposerToolbarLeading.tsx')

  assert.match(source, /ChatInputFunctionBar/u)
  assert.match(source, /ChatInputCore/u)
  assert.match(source, /ChatInputActionRow/u)
  assert.match(inputCore, /topSlot\?: ReactNode/u)
  assert.match(inputCore, /\{filePreview\}\s*\{topSlot\}\s*<div className=\{styles\.textareaWrapper\}>/u)
  assert.match(toolbarLeading, /activeChips\?: ReactNode/u)
  assert.match(toolbarLeading, /\{leftActions\}\s*\{bottomSlot\}\s*\{activeChips\}/u)
  assert.match(
    source,
    /topSlot=\{\s*<ChatInputFunctionBar[\s\S]*?placement="legacy"[\s\S]*?updateSelectedSkill=\{updateSelectedSkill\}\s*\/>\s*\}/u
  )
  assert.match(
    source,
    /activeChips=\{\s*<ChatInputFunctionBar[\s\S]*?placement="persistent"[\s\S]*?updateSelectedSkill=\{updateSelectedSkill\}\s*\/>\s*\}/u
  )
  assert.match(source, /planModeActive=\{selectedPromptFeatures\.has\('plan'\)\}/u)
  assert.match(source, /htmlArtifactsActive=\{selectedPromptFeatures\.has\('html-artifact'\)\}/u)
  assert.match(source, /goalModeActive=\{goalMode\}/u)
  assert.match(source, /<ChatInputCore/u)
  assert.match(source, /<ChatInputActionRow/u)
})

test('composer file chips can open attached files without triggering remove', () => {
  const chatInput = readRendererFile('components/chat/composer/ChatInput.tsx')
  const filePreview = readRendererFile('components/chat/composer/ComposerFilePreview.tsx')
  const composerControl = readRendererFile(
    'features/chat/hooks/useChatPageComposerSurface/buildChatPageComposerControl.ts'
  )
  const composerSurface = readRendererFile('features/chat/hooks/useChatPageComposerSurface/index.ts')

  assert.match(chatInput, /onOpenFile=\{onOpenFile\}/u)
  assert.match(filePreview, /onOpenFile\?: \(file: File\) => void \| Promise<void>/u)
  assert.match(filePreview, /const isOpenable = !!onOpenFile/u)
  assert.match(filePreview, /role=\{isOpenable \? 'button' : undefined\}/u)
  assert.match(filePreview, /tabIndex=\{isOpenable \? 0 : undefined\}/u)
  assert.match(filePreview, /onClick=\{isOpenable \? \(\) => onOpenFile\(file\) : undefined\}/u)
  assert.match(filePreview, /event\.stopPropagation\(\)/u)
  assert.match(filePreview, /event\.key === 'Enter' \|\| event\.key === ' '/u)
  assert.match(composerControl, /onOpenFile\?: \(file: File\) => void \| Promise<void>/u)
  assert.match(composerControl, /onOpenFile: optionalWhen\(capabilities\.attachFiles, onOpenFile\)/u)
  assert.match(composerSurface, /rendererIpc\.workspace\.openPath\(params\.currentSession\.id, filePath\)/u)
})

test('add menu owns plan and goal shortcuts while function bar renders their active chips', () => {
  const chatInput = readRendererFile('components/chat/composer/ChatInput.tsx')
  const functionBar = readRendererFile('components/chat/composer/ChatInputFunctionBar.tsx')
  const activeChipsBar = readRendererFile('components/chat/composer/ComposerActiveChipsBar.tsx')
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
  assert.match(activeChipsBar, /ListChecksIcon/u)
  assert.match(activeChipsBar, /CodeIcon/u)
  assert.match(activeChipsBar, /TargetIcon/u)
  assert.match(activeChipsBar, /planModeActive/u)
  assert.match(activeChipsBar, /htmlArtifactsActive/u)
  assert.match(activeChipsBar, /goalModeActive/u)
  assert.match(activeChipsBar, /onClearPlanMode/u)
  assert.match(activeChipsBar, /updateHtmlArtifacts\(false\)/u)
  assert.match(activeChipsBar, /onClearGoalMode/u)
  assert.match(activeChipsBar, /t\('chat\.composerPlanMode'\)/u)
  assert.match(activeChipsBar, /t\('chat\.composerHtmlArtifacts'\)/u)
  assert.match(activeChipsBar, /t\('chat\.composerGoalMode'\)/u)
  assert.match(activeChipsBar, /COMPOSER_FUNCTION_BAR_CHIP_CONFIG/u)
  assert.match(activeChipsBar, /function resolveComposerFunctionBarChipClassName/u)
  assert.match(activeChipsBar, /COMPOSER_FUNCTION_BAR_CHIP_CONFIG\[slot\]\.chipStyle/u)
  assert.match(activeChipsBar, /COMPOSER_FUNCTION_BAR_CHIP_CONFIG\[slot\]\.placement/u)
  assert.match(activeChipsBar, /if \(COMPOSER_FUNCTION_BAR_CHIP_CONFIG\[slot\]\.placement !== placement\) return \[\]/u)
  assert.match(activeChipsBar, /className=\{resolveComposerFunctionBarChipClassName\(slot\)\}/u)
  assert.match(activeChipsBar, /styles\.executionModeBar : styles\.activePluginBar/u)
  assert.doesNotMatch(activeChipsBar, /className=\{styles\.executionModeChip\}/u)
  assert.doesNotMatch(
    activeChipsBar,
    /case 'plugins':[\s\S]*?className=\{styles\.executionModeChip\}/u
  )
  assert.doesNotMatch(
    activeChipsBar,
    /case 'skills':[\s\S]*?className=\{styles\.executionModeChip\}/u
  )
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
  const {
    COMPOSER_FUNCTION_BAR_CHIP_CONFIG,
    COMPOSER_FUNCTION_BAR_CHIP_ORDER,
    COMPOSER_PRIMARY_PANEL_SLOT_ORDER,
  } =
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
  assert.deepEqual(
    [...COMPOSER_FUNCTION_BAR_CHIP_ORDER],
    [
      'plan',
      'html-artifact',
      'goal',
      'experimental',
      'browser-elements',
      'plugins',
      'skills',
    ]
  )
  assert.deepEqual(
    Object.fromEntries(
      COMPOSER_FUNCTION_BAR_CHIP_ORDER.map((slot) => [
        slot,
        COMPOSER_FUNCTION_BAR_CHIP_CONFIG[slot].chipStyle,
      ])
    ),
    {
      plan: 'execution',
      'html-artifact': 'execution',
      goal: 'execution',
      experimental: 'legacy',
      'browser-elements': 'legacy',
      plugins: 'legacy',
      skills: 'legacy',
    }
  )
  assert.deepEqual(
    Object.fromEntries(
      COMPOSER_FUNCTION_BAR_CHIP_ORDER.map((slot) => [
        slot,
        COMPOSER_FUNCTION_BAR_CHIP_CONFIG[slot].placement,
      ])
    ),
    {
      plan: 'persistent',
      'html-artifact': 'persistent',
      goal: 'persistent',
      experimental: 'legacy',
      'browser-elements': 'legacy',
      plugins: 'legacy',
      skills: 'legacy',
    }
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

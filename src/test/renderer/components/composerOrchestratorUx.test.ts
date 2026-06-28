/**
 * @test-meta
 * title: 编排模式 Composer UX
 * summary: 验证编排模式回到添加菜单入口，激活状态仍以 FunctionBar 芯片展示。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ComposerAddMenuPrimaryPanelPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/addMenu/ComposerAddMenuPrimaryPanel.tsx'
)
const ComposerActiveChipsBarPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/ComposerActiveChipsBar.tsx'
)
const UseChatPageComposerDraftQueueSubmissionPath = resolve(
  TestDir,
  '../../../renderer/src/features/chat/hooks/useChatPageComposerSurface/useChatPageComposerDraftQueueSubmission.ts'
)
const UseChatComposerDraftStatePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/composer/useChatComposerDraftState.ts'
)
const BuildChatPageComposerControlPath = resolve(
  TestDir,
  '../../../renderer/src/features/chat/hooks/useChatPageComposerSurface/buildChatPageComposerControl.ts'
)
const ChatComposerPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/ChatComposer.tsx'
)
const UsePlanModePreflightPath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/composer/usePlanModePreflight.ts'
)
const UseGoalModePreflightPath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/composer/useGoalModePreflight.ts'
)
const ZhCnMessagesPath = resolve(TestDir, '../../../renderer/src/i18n/messages/zh-CN.ts')
const EnUsMessagesPath = resolve(TestDir, '../../../renderer/src/i18n/messages/en-US.ts')

test('orchestrator is a project-scoped add-menu toggle, not an experimental submenu', async () => {
  const {
    COMPOSER_FUNCTION_BAR_CHIP_ORDER,
    COMPOSER_PRIMARY_PANEL_SLOT_ORDER,
  } = await import('../../../renderer/src/components/chat/composer/composerPrimaryPanelOrder')
  const primaryPanel = readFileSync(ComposerAddMenuPrimaryPanelPath, 'utf8')

  assert.deepEqual(COMPOSER_PRIMARY_PANEL_SLOT_ORDER, [
    'quick-prompts',
    'attachments',
    'plan',
    'html-artifact',
    'goal',
    'orchestrator',
    'plugins',
    'skills',
  ])
  assert.equal(COMPOSER_FUNCTION_BAR_CHIP_ORDER.includes('experimental'), true)
  assert.doesNotMatch(primaryPanel, /case 'experimental':/u)
  assert.doesNotMatch(primaryPanel, /getSubmenuTriggerProps<HTMLButtonElement>\('experimental'/u)
  assert.match(primaryPanel, /case 'orchestrator':/u)
  assert.match(primaryPanel, /checked=\{orchestratorModeActive\}/u)
  assert.match(primaryPanel, /onCheckedChange=\{updateOrchestratorMode\}/u)
})

test('orchestrator active chip uses flow arrow icon and experimental tooltip', () => {
  const source = readFileSync(ComposerActiveChipsBarPath, 'utf8')

  assert.match(source, /FlowArrowIcon size=\{12\} weight="bold"/u)
  assert.match(source, /formatComposerMenuItemHelp\(t\('chat\.composerOrchestratorModeHint'\)/u)
  assert.match(source, /chipDataPluginId="orchestrator"[\s\S]*?tone="experimental"/u)
})

test('composer scopes orchestrator mode to the active project workspace root', () => {
  const surfaceHook = readFileSync(UseChatPageComposerDraftQueueSubmissionPath, 'utf8')
  const draftHook = readFileSync(UseChatComposerDraftStatePath, 'utf8')

  assert.match(surfaceHook, /WorkspaceSpaceKind\.Project/u)
  assert.doesNotMatch(surfaceHook, /loadPersistedSessionWorkspace/u)
  assert.match(surfaceHook, /const activeProjectRoot = currentSession\.projectRef\?\.trim\(\) \|\| null/u)
  assert.match(surfaceHook, /orchestratorScopeKey:\s*activeOrchestratorProjectKey/u)
  assert.match(surfaceHook, /canUseOrchestrator\s*=\s*isPresent\(activeOrchestratorProjectKey\)/u)
  assert.match(draftHook, /orchestratorScopeKey/u)
  assert.match(draftHook, /composerOrchestratorModesByScopeCache/u)
})

test('composer draft state is scoped to the active workspace context', () => {
  const surfaceHook = readFileSync(UseChatPageComposerDraftQueueSubmissionPath, 'utf8')
  const buildComposerControl = readFileSync(BuildChatPageComposerControlPath, 'utf8')
  const chatComposer = readFileSync(ChatComposerPath, 'utf8')
  const draftStateCall = surfaceHook.match(
    /const composerDraft = useChatComposerDraftState\(\{(?<body>[\s\S]*?)\n  \}\)/u
  )?.groups?.body
  const queuedDraftsCall = surfaceHook.match(
    /const queuedComposerDrafts = useQueuedComposerDrafts\(\{(?<body>[\s\S]*?)\n  \}\)/u
  )?.groups?.body

  assert.match(surfaceHook, /resolveChatComposerWorkspaceContextDraftScopeKey\(currentSession\)/u)
  assert.match(surfaceHook, /useChatPageComposerMonotonicSessionSync\(composerDraftScopeKey/u)
  assert.match(surfaceHook, /scopeKey:\s*composerDraftScopeKey/u)
  assert.match(buildComposerControl, /scopeKey:\s*wiring\.composerDraft\.scopeKey/u)
  assert.match(chatComposer, /<ChatInput[\s\S]*?key=\{control\.scopeKey\}/u)
  assert.ok(draftStateCall)
  assert.match(draftStateCall, /scopeId:\s*composerDraftScopeKey/u)
  assert.doesNotMatch(draftStateCall, /currentSession\.id/u)
  assert.ok(queuedDraftsCall)
  assert.match(queuedDraftsCall, /scopeId:\s*composerDraftScopeKey/u)
  assert.doesNotMatch(queuedDraftsCall, /currentSession\.id/u)
})

test('composer preflight cards are scoped to the active workspace context', () => {
  const surfaceHook = readFileSync(UseChatPageComposerDraftQueueSubmissionPath, 'utf8')
  const planPreflightHook = readFileSync(UsePlanModePreflightPath, 'utf8')
  const goalPreflightHook = readFileSync(UseGoalModePreflightPath, 'utf8')

  assert.match(
    surfaceHook,
    /usePlanModePreflight\(\{[\s\S]*?scopeKey:\s*composerDraftScopeKey/u
  )
  assert.match(
    surfaceHook,
    /useGoalModePreflight\(\{[\s\S]*?scopeKey:\s*composerDraftScopeKey/u
  )
  assert.match(surfaceHook, /setPendingPreflightDecisionMessage\(null\)[\s\S]*composerDraftScopeKey/u)

  for (const hookSource of [planPreflightHook, goalPreflightHook]) {
    assert.match(hookSource, /scopeKey\?:\s*LooseOptional<string>/u)
    assert.match(hookSource, /scopeKey = 'session'/u)
    assert.match(hookSource, /cardState\?\.scopeKey === activeScopeKey/u)
    assert.match(hookSource, /pendingRef\.current = \{[\s\S]*?scopeKey/u)
    assert.match(hookSource, /finishPending\(false\)[\s\S]*scopeKey/u)
  }
})

test('orchestrator i18n labels drop redundant experimental prefix from main label and hint', () => {
  const zhCn = readFileSync(ZhCnMessagesPath, 'utf8')
  const enUs = readFileSync(EnUsMessagesPath, 'utf8')

  assert.match(zhCn, /composerOrchestratorMode: '编排模式'/u)
  assert.doesNotMatch(zhCn, /composerOrchestratorMode: '多 Agent 编排'/u)
  assert.match(
    zhCn,
    /composerOrchestratorModeHint:\s*\n\s*'开启后主 Agent 执行 Discovery→Mutate→Verify 等编排阶段，而非单轮直接改代码。'/u
  )
  assert.doesNotMatch(zhCn, /composerOrchestratorModeHint:[^\n]*仅在「实验」运行档位下可用/u)

  assert.match(enUs, /composerOrchestratorMode: 'Orchestration'/u)
  assert.doesNotMatch(enUs, /composerOrchestratorMode: 'Multi-agent orchestration'/u)
  assert.match(
    enUs,
    /composerOrchestratorModeHint:\s*\n\s*'When on, the primary agent runs through Discovery→Mutate→Verify orchestration phases instead of a single direct edit loop.'/u
  )
  assert.doesNotMatch(enUs, /composerOrchestratorModeHint:[^\n]*Available only in Experimental run mode/u)
})

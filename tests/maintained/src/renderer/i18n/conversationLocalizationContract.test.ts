import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, test } from 'node:test'

import { getToolActivityGroupSummary } from '@velaros-ai/ui/conversation'
import type { ToolCallBlock } from '@velaros-ai/ui/conversation/contracts'

import { type MessageKey, readMessage } from '@/i18n'
import '@/runtime/conversation/createDesktopConversationLocalization'

/**
 * @velaros-ai/ui 的 conversation 门面故意把 key 类型收成 string，宿主必须自行持有翻译目录。
 * 版本升级必须复核这份清单，避免包内新增 key 再次以裸路径出现在产品界面。
 */
const CONVERSATION_UI_I18N_CONTRACT_VERSION = '0.2.24'
const CONVERSATION_UI_HOST_MESSAGE_KEYS = [
  'browser.elementPickerSteps',
  'browser.modelImageGroup',
  'chat.codeBlockShowPreview',
  'chat.codeBlockShowSource',
  'commandTool.backgroundPorts',
  'commandTool.backgroundStarted',
  'commandTool.exitCodeDuration',
  'commandTool.finished',
  'commandTool.metaDirectory',
  'commandTool.metaResult',
  'commandTool.metaType',
  'commandTool.purposeBuild',
  'commandTool.purposeGitAdd',
  'commandTool.purposeGitCommit',
  'commandTool.purposeGitDiff',
  'commandTool.purposeGitGeneric',
  'commandTool.purposeGitStatus',
  'commandTool.purposeGitSwitch',
  'commandTool.purposeInspectFiles',
  'commandTool.purposeInstallDeps',
  'commandTool.purposeLint',
  'commandTool.purposeLintGeneric',
  'commandTool.purposePython',
  'commandTool.purposeShell',
  'commandTool.purposeStartDev',
  'commandTool.purposeStartLocal',
  'commandTool.purposeTest',
  'commandTool.purposeTypecheck',
  'commandTool.purposeTypecheckGeneric',
  'commandTool.sectionBackground',
  'commandTool.sectionCommand',
  'commandTool.sectionError',
  'commandTool.sectionProgress',
  'commandTool.sectionStderr',
  'commandTool.sectionStdout',
  'commandTool.statusBackground',
  'commandTool.statusCompleted',
  'commandTool.statusFailed',
  'commandTool.statusRunning',
  'commandTool.statusTimedOut',
  'commandTool.timedOut',
  'commandTool.truncated',
  'common.approve',
  'common.environmentContext',
  'common.expand',
  'common.open',
  'common.reject',
  'common.shortListSeparator',
  'common.skip',
  'confirmation.back',
  'confirmation.confirmRejection',
  'confirmation.genericRejectionPlaceholder',
  'confirmation.mcpToolDescription',
  'confirmation.mcpToolTitle',
  'confirmation.optionalNote',
  'confirmation.skillLoadDescription',
  'confirmation.skillLoadId',
  'confirmation.skillLoadTitle',
  'confirmation.toolCategoryDescription',
  'confirmation.toolCategoryTitle',
  'confirmation.toolCategoryTool',
  'debug.toolMetadata',
  'debug.toolProgress',
  'sessionStickyDock.barLabel',
  'status.aborted',
  'status.awaitingConfirmation',
  'status.awaitingConfirmationDescription',
  'status.awaitingConfirmationTitle',
  'status.awaitingInput',
  'status.awaitingInputContinue',
  'status.awaitingInputContinueAnswer',
  'status.awaitingInputDescription',
  'status.awaitingInputPlaceholder',
  'status.awaitingInputSubmit',
  'status.awaitingInputSubmitting',
  'status.awaitingInputTitle',
  'status.completed',
  'status.failed',
  'status.failedDescription',
  'status.failedTitle',
  'status.idle',
  'status.phaseBuildingPrompt',
  'status.phaseCapturingBrowserScreenshot',
  'status.phaseCollectingContext',
  'status.phaseCompleted',
  'status.phaseCreatingTask',
  'status.phaseExecuting',
  'status.phaseExecutingTool',
  'status.phasePlanning',
  'status.phasePreparingTools',
  'status.phaseRequestingModel',
  'status.phaseResearching',
  'status.phaseSynthesizing',
  'status.phaseUnderstanding',
  'status.phaseVerifying',
  'status.phaseWaitingConfirmation',
  'status.phaseWaitingUserBrowser',
  'status.reconnecting',
  'status.reconnectingDescription',
  'status.reconnectingDescriptionIndefinite',
  'status.reconnectingIndefinite',
  'status.reconnectingTitle',
  'status.runAbortedDescription',
  'status.runAbortedTitle',
  'status.running',
  'status.seeErrorInContent',
  'status.stoppedRun',
  'status.totalTurns',
  'systemToolInstall.alreadyAvailable',
  'systemToolInstall.availableSummary',
  'systemToolInstall.awaitingOrInstalling',
  'systemToolInstall.awaitingOrInstallingSummary',
  'systemToolInstall.command',
  'systemToolInstall.commandDetails',
  'systemToolInstall.compactLabel',
  'systemToolInstall.compactSuggestionDescription',
  'systemToolInstall.defaultTool',
  'systemToolInstall.doNotInstall',
  'systemToolInstall.error',
  'systemToolInstall.install',
  'systemToolInstall.installResult',
  'systemToolInstall.installResultSummary',
  'systemToolInstall.installed',
  'systemToolInstall.installing',
  'systemToolInstall.noAutomaticSuggestionSummary',
  'systemToolInstall.noInstallCommandSummary',
  'systemToolInstall.notCompleted',
  'systemToolInstall.path',
  'systemToolInstall.rejectDraftFallback',
  'systemToolInstall.rejectDraftWithReason',
  'systemToolInstall.rejected',
  'systemToolInstall.rejectedFallback',
  'systemToolInstall.rejectedWithReason',
  'systemToolInstall.requestTitle',
  'systemToolInstall.result',
  'systemToolInstall.suggestionRejectionPlaceholder',
  'systemToolInstall.suggestionTitle',
  'systemToolInstall.tellModel',
  'toolSummary.activityAskedUserCountMany',
  'toolSummary.activityAskedUserCountOne',
  'toolSummary.activityCommandCountMany',
  'toolSummary.activityCommandCountOne',
  'toolSummary.activityConfirmationCountMany',
  'toolSummary.activityConfirmationCountOne',
  'toolSummary.activityEditedFilesMany',
  'toolSummary.activityEditedFilesOne',
  'toolSummary.activityExploredFilesMany',
  'toolSummary.activityExploredFilesOne',
  'toolSummary.activityPlanUpdateCountMany',
  'toolSummary.activityPlanUpdateCountOne',
  'toolSummary.activitySearchCountMany',
  'toolSummary.activitySearchCountOne',
  'toolSummary.activitySeparator',
  'toolSummary.activityUsedToolCountMany',
  'toolSummary.activityUsedToolCountOne',
  'toolSummary.groupMultiple',
  'toolSummary.noResults',
  'toolSummary.planNoSteps',
  'toolSummary.resultCount',
  'toolSummary.running',
  'toolSummary.runningAction',
  'userActionForm.recommended',
  'userActionForm.selectPlaceholder',
  'userActionForm.submit',
  'userActionForm.wizardIncomplete',
  'userActionForm.wizardMulti',
  'userActionForm.wizardNext',
  'userActionForm.wizardPrev',
  'userActionForm.wizardSend',
  'userActionForm.wizardSingle',
  'userActionForm.wizardStep',
] as const satisfies readonly MessageKey[]

function toolBlock(toolCallId: string, toolName: string, result?: unknown): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId,
    toolName,
    args: {},
    result,
  }
}

void describe('conversation localization host contract', () => {
  void test('forces a localization review whenever the UI package version changes', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(process.cwd(), 'node_modules/@velaros-ai/ui/package.json'), 'utf8')
    ) as { version?: string }

    assert.equal(manifest.version, CONVERSATION_UI_I18N_CONTRACT_VERSION)
  })

  void test('resolves every host-owned conversation key in both locales', () => {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      for (const key of CONVERSATION_UI_HOST_MESSAGE_KEYS) {
        assert.notEqual(readMessage(locale, key), key, `${locale} is missing ${key}`)
      }
    }
  })

  void test('renders the redesigned activity summary without leaking translation keys', () => {
    const blocks = [
      toolBlock('search', 'project:search'),
      toolBlock('read', 'project:read', { snapshot: { path: '/workspace/package.json' } }),
      toolBlock('generic', 'memory:get'),
    ]

    assert.equal(
      getToolActivityGroupSummary(blocks, 'zh-CN'),
      '已探索 1 个文件，进行了 1 次搜索，调用了 1 次工具'
    )
    assert.equal(
      getToolActivityGroupSummary(blocks, 'en-US'),
      'explored 1 file, 1 search, called 1 tool'
    )
  })
})

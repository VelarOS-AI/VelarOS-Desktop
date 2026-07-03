/**
 * @test-meta
 * title: 定时任务 RUNBOOK 表单呈现
 * summary: 渲染层 · tasks：新建任务弹窗使用 RUNBOOK 文案、多行占位和紧凑单行调度按钮布局。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const composerPath = fileURLToPath(
  new URL(
    '../../../../renderer/src/features/tasks/components/ScheduledTaskComposerDialog.tsx',
    import.meta.url
  )
)
const cssPath = fileURLToPath(
  new URL('../../../../renderer/src/styles/features/tasks/TasksPage.module.css', import.meta.url)
)
const zhMessagesPath = fileURLToPath(
  new URL('../../../../renderer/src/i18n/messages/zh-CN.ts', import.meta.url)
)
const enMessagesPath = fileURLToPath(
  new URL('../../../../renderer/src/i18n/messages/en-US.ts', import.meta.url)
)

test('ScheduledTaskComposerDialog presents the prompt field as a runbook', () => {
  const source = readFileSync(composerPath, 'utf8')
  const css = readFileSync(cssPath, 'utf8')
  const zhMessages = readFileSync(zhMessagesPath, 'utf8')
  const enMessages = readFileSync(enMessagesPath, 'utf8')

  assert.match(source, /className=\{cx\('scheduledTaskComposerDialog'\)\}/u)
  assert.match(source, /className=\{cx\('runbookLabelCluster'\)\}/u)
  assert.match(source, /tasksPage\.fieldPromptHint/u)
  assert.match(source, /rows=\{8\}/u)
  assert.match(source, /import \{ Result \} from '@velaros\/core\/result'/u)
  assert.match(source, /const handlePickWorkspaceRoot = async \(\): Promise<void> =>/u)
  assert.match(source, /rendererIpc\.workspace\.pickDirectory\(\)/u)
  assert.match(source, /className=\{cx\('workspaceDirectoryPicker'\)\}/u)
  assert.match(source, /className=\{cx\(\s*'workspaceDirectoryValue'/u)
  assert.doesNotMatch(source, /disabled=\{submitting \|\| installedSkills\.isEmpty\}/u)
  assert.doesNotMatch(source, /className=\{cx\('workspaceDirectoryChooseButton'\)\}/u)
  assert.doesNotMatch(source, /tasksPage\.chooseWorkspaceRoot/u)
  assert.doesNotMatch(source, /<Input[\s\S]*id="scheduled-task-workspace"[\s\S]*onChange=\{\(event\) => setWorkspaceRoot/u)

  assert.match(css, /\.scheduledTaskComposerDialog\s*\{\s*@apply w-\[min\(94vw,34rem\)\]/u)
  assert.match(css, /\.scheduleFrequencyGroup\s*\{\s*@apply flex flex-nowrap/u)
  assert.match(css, /overflow-x-auto/u)
  assert.match(css, /\.scheduleFrequencyButton\s*\{\s*@apply flex-shrink-0/u)
  assert.match(css, /\.workspaceDirectoryPicker\s*\{/u)
  assert.match(css, /\.workspaceDirectoryValue\s*\{/u)
  assert.match(css, /\.workspaceDirectoryValue:global\(\.velar-button\)/u)
  assert.match(css, /\.workspaceDirectoryValue:global\(\.velar-button:hover\)/u)
  assert.match(css, /transition:\s*none/u)
  assert.match(css, /transform:\s*none/u)
  assert.doesNotMatch(css, /\.workspaceDirectoryChooseButton\s*\{/u)
  assert.match(css, /\.timezoneSelectTrigger\s*\{/u)
  assert.match(css, /\.timezoneSelectTrigger:global\(\.velar-select-trigger\)/u)
  assert.match(css, /background:\s*var\(--card\)/u)
  assert.match(css, /border-color:\s*var\(--border\)/u)
  assert.match(css, /height:\s*var\(--ui-control-height-sm\)/u)
  assert.match(css, /\.timezoneSelectTrigger\s+:global\(\.velar-select-trigger-content\)/u)

  assert.match(zhMessages, /fieldPrompt:\s*'RUNBOOK'/u)
  assert.match(zhMessages, /fieldPromptHint:\s*'Velar 每次运行时读取'/u)
  assert.match(
    zhMessages,
    /# 目标\\n你希望 Velar 完成什么？\\n\\n# 上下文\\n这是给谁的？有什么约束？\\n\\n# 步骤\\n1\. \.\.\.\\n2\. \.\.\./u
  )
  assert.match(zhMessages, /fieldWorkspaceRootPlaceholder:\s*'点击选择项目文件夹'/u)
  assert.doesNotMatch(zhMessages, /chooseWorkspaceRoot:/u)

  assert.match(enMessages, /fieldPrompt:\s*'RUNBOOK'/u)
  assert.match(enMessages, /fieldPromptHint:\s*'Velar reads this on each run'/u)
  assert.match(
    enMessages,
    /# Goal\\nWhat should Velar accomplish\?\\n\\n# Context\\nWho is this for\? What constraints matter\?\\n\\n# Steps\\n1\. \.\.\.\\n2\. \.\.\./u
  )
  assert.match(enMessages, /fieldWorkspaceRootPlaceholder:\s*'Select a project folder'/u)
  assert.doesNotMatch(enMessages, /chooseWorkspaceRoot:/u)
})

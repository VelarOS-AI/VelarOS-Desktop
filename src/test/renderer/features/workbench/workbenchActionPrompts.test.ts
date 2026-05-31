/**
 * @test-meta
 * title: 操作提示词
 * summary: 渲染层 · 功能：验证操作提示词的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildWorkbenchActionPrompts,
  type BuildWorkbenchActionPromptsInput,
} from '../../../../renderer/src/features/workbench/models/actions/workbenchActionPrompts'
import type { WorkbenchProjectContextIndex } from '../../../../renderer/src/features/workbench/models/project/workbenchProjectContextIndex'
import type { AppLocale, WorkbenchDirectoryEntry } from '../../../../shared/types'

const selectedEntry: WorkbenchDirectoryEntry = {
  name: 'ActionPanel.tsx',
  path: 'src/features/workbench/components/actions/ActionPanel.tsx',
  type: 'file',
  size: 100,
  modifiedAt: 1,
  hasChildren: false,
}

const projectContextIndex: WorkbenchProjectContextIndex = {
  files: [
    {
      path: 'src/features/workbench/components/actions/ActionPanel.tsx',
      name: 'ActionPanel.tsx',
      language: 'TypeScript',
    },
  ],
  symbols: [
    {
      label: 'ActionPanel',
      path: 'src/features/workbench/components/actions/ActionPanel.tsx',
      language: 'TypeScript',
      count: 2,
    },
  ],
  loadedDirectoryCount: 3,
  indexedFileCount: 12,
}

function buildInput(
  overrides: Partial<BuildWorkbenchActionPromptsInput> = {}
): BuildWorkbenchActionPromptsInput {
  return {
    locale: 'zh-CN' as AppLocale,
    projectName: 'VelarOS',
    projectRoot: '/repo',
    selectedEntry,
    selectedFilePath: null,
    selectedFileContent: '',
    selectedFileLanguage: '',
    openFiles: [],
    selectedFileOutline: [],
    selectedFileProblems: [],
    hasUnsavedChanges: false,
    projectContextIndex,
    commandInput: '',
    commandResult: null,
    suggestedCommand: null,
    runConfigurations: [],
    isValidationStale: false,
    ...overrides,
  }
}

test('workbench action prompts summarize project context and preferred verification command', () => {
  const actions = buildWorkbenchActionPrompts(
    buildInput({
      suggestedCommand: 'bun run check',
    })
  )
  const implementation = actions.find((action) => action.id === 'implementation-pass')

  assert.equal(implementation?.disabled, false)
  assert.equal(implementation?.command, 'bun run check')
  assert.match(implementation?.prompt ?? '', /工程：VelarOS/)
  assert.match(implementation?.prompt ?? '', /已索引 12 个文件/)
  assert.match(implementation?.prompt ?? '', /建议验证命令：bun run check/)
})

test('workbench action prompts include current editor draft for selected-file action', () => {
  const actions = buildWorkbenchActionPrompts(
    buildInput({
      selectedFilePath: selectedEntry.path,
      selectedFileContent: 'export function ActionPanel() { return null }\n',
      selectedFileLanguage: 'TypeScript',
      hasUnsavedChanges: true,
      projectContextIndex,
      commandInput: 'bun test',
      isValidationStale: true,
    })
  )
  const selectedFileAction = actions.find((action) => action.id === 'selected-file')

  assert.equal(selectedFileAction?.disabled, false)
  assert.equal(selectedFileAction?.command, 'bun test')
  assert.match(selectedFileAction?.prompt ?? '', /未保存改动/)
  assert.match(selectedFileAction?.prompt ?? '', /```typescript/)
  assert.match(selectedFileAction?.prompt ?? '', /ActionPanel/)
})

test('workbench action prompts disable selected-file action when no file is selected', () => {
  const actions = buildWorkbenchActionPrompts(
    buildInput({
      locale: 'en-US',
      selectedEntry: null,
    })
  )

  assert.equal(actions.find((action) => action.id === 'selected-file')?.disabled, true)
  assert.match(
    actions.find((action) => action.id === 'verification')?.prompt ?? '',
    /Run one verification loop/
  )
})

test('workbench action prompts carry IDE context into engineering actions', () => {
  const actions = buildWorkbenchActionPrompts(
    buildInput({
      selectedFilePath: selectedEntry.path,
      selectedFileContent: 'console.log("debug")\n',
      selectedFileLanguage: 'TypeScript',
      openFiles: [
        {
          path: 'src/features/workbench/components/editor/EditorPanel.tsx',
          language: 'TypeScript',
          isDirty: true,
        },
      ],
      selectedFileOutline: [
        {
          id: '1:function:ActionPanel',
          kind: 'function',
          label: 'ActionPanel',
          line: 1,
          column: 17,
        },
      ],
      selectedFileProblems: [
        {
          id: '1:console:1',
          kind: 'console',
          severity: 'warning',
          line: 1,
          column: 1,
          excerpt: 'console.log("debug")',
        },
      ],
      runConfigurations: [
        {
          id: 'suggestion:bun run check',
          label: 'check',
          command: 'bun run check',
          source: 'package.json',
          kind: 'check',
        },
      ],
    })
  )
  const fixProblems = actions.find((action) => action.id === 'fix-problems')
  const implementation = actions.find((action) => action.id === 'implementation-pass')

  assert.equal(fixProblems?.disabled, false)
  assert.equal(fixProblems?.command, 'bun run check')
  assert.match(implementation?.prompt ?? '', /已打开文件/)
  assert.match(implementation?.prompt ?? '', /当前文件大纲/)
  assert.match(implementation?.prompt ?? '', /当前文件 Problems/)
  assert.match(implementation?.prompt ?? '', /可用运行配置/)
})

test('workbench action prompts include latest failed validation output', () => {
  const actions = buildWorkbenchActionPrompts(
    buildInput({
      commandResult: {
        projectRoot: '/repo',
        command: 'bun run check',
        cwd: '.',
        exitCode: 1,
        signal: null,
        stdout: 'typecheck failed',
        stderr: 'src/App.tsx(4,1): error TS2304: Cannot find name MissingThing.',
        durationMs: 1200,
        timedOut: false,
        truncated: false,
        success: false,
        startedAt: 1,
        finishedAt: 2,
      },
    })
  )
  const verification = actions.find((action) => action.id === 'verification')

  assert.match(verification?.prompt ?? '', /最近验证：失败/)
  assert.match(verification?.prompt ?? '', /最近验证输出片段/)
  assert.match(verification?.prompt ?? '', /TS2304/)
})

test('workbench action prompts promote command diagnostics into fix-problems action', () => {
  const actions = buildWorkbenchActionPrompts(
    buildInput({
      problemLocations: [
        {
          path: 'src/App.tsx',
          kind: 'command',
          severity: 'error',
          line: 4,
          column: 1,
          excerpt: 'error TS2304: Cannot find name MissingThing.',
        },
      ],
      commandInput: 'bun run typecheck',
    })
  )
  const fixProblems = actions.find((action) => action.id === 'fix-problems')

  assert.equal(fixProblems?.disabled, false)
  assert.equal(fixProblems?.command, 'bun run typecheck')
  assert.match(fixProblems?.prompt ?? '', /工程 Problems/)
  assert.match(fixProblems?.prompt ?? '', /src\/App\.tsx:4:1/)
})

test('workbench action prompts expose dev-workbench only for VelarOS projects', () => {
  const genericActions = buildWorkbenchActionPrompts(
    buildInput({
      projectName: 'Customer App',
      projectRoot: '/repo/customer-app',
    })
  )
  const velarosActions = buildWorkbenchActionPrompts(
    buildInput({
      projectName: 'VelarOS Desktop',
      projectRoot: '/Users/mac/VelarOS-Desktop',
      suggestedCommand: 'bun run check',
    })
  )
  const devWorkbench = velarosActions.find((action) => action.id === 'dev-workbench-loop')

  assert.equal(
    genericActions.some((action) => action.id === 'dev-workbench-loop'),
    false
  )
  assert.equal(devWorkbench?.disabled, false)
  assert.equal(devWorkbench?.command, 'bun run scripts:run check:architecture')
  assert.match(devWorkbench?.prompt ?? '', /开发工作台闭环/)
  assert.match(devWorkbench?.prompt ?? '', /当前项目验证入口/)
  assert.match(devWorkbench?.prompt ?? '', /项目文档与规范/)
  assert.match(devWorkbench?.prompt ?? '', /docs\/harness\/documentation-sync\.md/)
  assert.match(devWorkbench?.prompt ?? '', /docs\/modules\/workbench\.md/)
  assert.match(devWorkbench?.prompt ?? '', /bun run scripts:run check:architecture/)
  assert.match(devWorkbench?.prompt ?? '', /同步更新对应文档/)
})

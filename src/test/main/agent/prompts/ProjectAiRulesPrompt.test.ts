/**
 * @test-meta
 * title: 项目规则提示词
 * summary: 主进程 · 智能体提示词：项目规则提示词的组装、片段与注入规则。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import {
  createRuntimePromptSegments,
  ProjectAiRulesPrompt,
  PromptRegistry,
  type RuntimePromptSnapshot,
  scanProjectAiRules,
} from '@velaros/agent-runtime'

async function withTempProject<T>(action: (rootPath: string) => Promise<T>): Promise<T> {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-ai-rules-'))
  try {
    return await action(rootPath)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
}

function createSnapshot(overrides: Partial<RuntimePromptSnapshot> = {}): RuntimePromptSnapshot {
  return {
    locale: 'zh-CN',
    roleLabel: 'Solo worker',
    agentSurfaceId: 'chat',
    workflowType: 'coding-task',
    thinkingDepth: 'balanced',
    developerContext: null,
    browserModeActive: false,
    browserUrl: null,
    browserWorkspaceRoot: null,
    browserUserActivitySummary: null,
    browserIntentHint: null,
    browserAssetSummary: null,
    activeWorkspaceRoot: '/repo',
    activeWorkspaceRootSource: 'project',
    visibleRoots: ['[project] /repo'],
    hiddenRootCount: 0,
    toolCategories: ['general', 'workspace-inspect'],
    toolSurfaceProfile: 'guided',
    runProfile: 'balanced',
    toolCapabilityCategories: [],
    requestableToolCapabilityCategories: [],
    systemToolHints: [],
    canRefreshShellEnvironment: true,
    canStartBackgroundCommands: true,
    modifiedCount: 0,
    modifiedCountIsAcknowledged: false,
    verificationStatus: '无',
    canUpdatePlan: true,
    userRequestedPlan: false,
    goalMode: false,
    selectedPromptFeatureLabels: [],
    autoPromptFeatureLabels: [],
    availableSkills: [],
    executionPlanPreview: null,
    activeContextArtifacts: [],
    activeContextGovernanceReport: null,
    sessionActiveDirectives: [],
    currentExecutionAdvice: null,
    browserModeProjectActivityCount: null,
    recentToolFailures: [],
    autoMemoryEnabled: true,
    projectExecutionWorkflow: null,
    projectAiRulesPrompt: null,
    devEnvironmentContext: null,
    workspaceFilesystemTouchHint: null,
    workspaceActiveEditorHint: null,
    workspaceCollaborationHint: null,
    ...overrides,
  }
}

test('scanProjectAiRules loads Velar and compatible editor rules in priority order', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, '.velar'), { recursive: true })
    await mkdir(join(rootPath, '.cursor', 'rules'), { recursive: true })
    await writeFile(join(rootPath, '.velar', 'rules.md'), 'Use bun for scripts.')
    await writeFile(join(rootPath, 'AGENTS.md'), 'Prefer existing architecture.')
    await writeFile(join(rootPath, 'CLAUDE.md'), 'Claude-specific project note.')
    await writeFile(join(rootPath, '.cursorrules'), 'Legacy cursor rule.')
    await writeFile(join(rootPath, '.cursor', 'rules', 'frontend.mdc'), 'Cursor MDC rule.')

    const context = await scanProjectAiRules(rootPath)

    assert.ok(context)
    assert.deepEqual(
      context.files.map((file) => file.relativePath),
      ['.velar/rules.md', 'AGENTS.md', 'CLAUDE.md', '.cursorrules', '.cursor/rules/frontend.mdc']
    )
    assert.deepEqual(
      context.files.map((file) => file.source),
      ['velar', 'codex', 'claude', 'cursor', 'cursor']
    )

    const prompt = new ProjectAiRulesPrompt().formatProjectAiRulesContext(context)

    assert.ok(prompt)
    assert.match(prompt, /Velar 原生规则 > Codex\/AGENTS\.md > Claude Code > Cursor/)
    assert.match(prompt, /\.velar\/rules\.md/)
    assert.match(prompt, /Use bun for scripts/)
    assert.match(prompt, /\.cursor\/rules\/frontend\.mdc/)
  })
})

test('scanProjectAiRules applies file and total context budgets', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, '.velar'), { recursive: true })
    await writeFile(join(rootPath, '.velar', 'rules.md'), 'A'.repeat(200))
    await writeFile(join(rootPath, 'AGENTS.md'), 'B'.repeat(200))

    const context = await scanProjectAiRules(rootPath, {
      maxFileBytes: 32,
      maxTotalChars: 40,
    })

    assert.ok(context)
    assert.equal(context.files.length, 2)
    assert.equal(context.truncatedFiles, 2)
    assert.equal(context.files[0].content.length, 32)
    assert.equal(context.files[1].content.length, 8)
  })
})

test('createRuntimePromptSegments injects project AI rules for active user projects', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        projectAiRulesPrompt:
          '项目 AI 规则（当前激活工作区）：\n--- .velar/rules.md (Velar native) ---\nUse bun.',
      })
    )
  )

  const projectRules = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.project-ai-rules')

  assert.ok(projectRules)
  assert.match(projectRules.text, /项目 AI 规则/)
  assert.match(projectRules.text, /\.velar\/rules\.md/)
  assert.match(projectRules.text, /Use bun/)
})

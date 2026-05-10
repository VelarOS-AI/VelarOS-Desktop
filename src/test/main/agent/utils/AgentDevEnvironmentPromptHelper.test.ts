import assert from 'node:assert/strict'
import { test } from 'bun:test'
import type { SystemDevEnvironmentSummary } from '../../../../shared/types'
import type { AgentRoleResolution } from '../../../../main/agent/AgentRoleEngine'
import { AgentDevEnvironmentPromptHelper } from '../../../../main/agent/utils/AgentDevEnvironmentPromptHelper'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }),
})

function createRoleResolution(
  workflowType: AgentRoleResolution['workflowType'] = 'coding-task'
): AgentRoleResolution {
  return {
    id: 'coder',
    label: '编码者',
    description: 'test coder',
    workflowType,
    systemPrompt: '',
    skillMarkdown: '',
    skillDescriptors: [],
    enabledToolCategories: ['workspace-inspect', 'workspace-edit', 'workspace-execute'],
    allowedTools: [],
    usesCodingContext: true,
    nextAllowedRoles: [],
    routeNote: '',
    contract: {} as never,
  }
}

function createSummary(): SystemDevEnvironmentSummary {
  return {
    generatedAt: 1,
    headline: '当前最可能活跃项目是 VelarOS Desktop。',
    activeProject: {
      confidence: 0.95,
      evidence: ['workspace root'],
      alternatives: [],
      project: {
        path: '/repo/VelarOS-Desktop',
        name: 'VelarOS Desktop',
        projectKinds: ['javascript'],
        markers: [],
        packageManager: 'bun',
        packageName: 'velaros-desktop',
        scripts: [
          { name: 'dev', command: 'bun run check:architecture && electron-vite dev' },
          { name: 'check', command: 'bun run check:architecture && bun run typecheck' },
          { name: 'typecheck', command: 'bun run typecheck:node && bun run typecheck:web' },
        ],
        hasGit: true,
        repoRoot: '/repo/VelarOS-Desktop',
        lastModifiedAt: 1,
        confidence: 0.9,
        score: 100,
        lastActiveAt: 1,
        evidence: ['workspace root'],
        runningTaskCount: 0,
        hasUncommittedChanges: true,
        gitBranch: 'main',
      },
    },
    projectContext: {
      project: {
        path: '/repo/VelarOS-Desktop',
        name: 'VelarOS Desktop',
        projectKinds: ['javascript'],
        markers: [],
        packageManager: 'bun',
        packageName: 'velaros-desktop',
        scripts: [
          { name: 'dev', command: 'bun run check:architecture && electron-vite dev' },
          { name: 'check', command: 'bun run check:architecture && bun run typecheck' },
          { name: 'typecheck', command: 'bun run typecheck:node && bun run typecheck:web' },
        ],
        hasGit: true,
        repoRoot: '/repo/VelarOS-Desktop',
        lastModifiedAt: 1,
        confidence: 0.9,
      },
      gitStatus: {
        branch: 'main',
        upstream: null,
        ahead: 0,
        behind: 0,
        isClean: false,
        changedFiles: 2,
        stagedFiles: 0,
        unstagedFiles: 2,
        untrackedFiles: 0,
        entries: [],
      },
      changedFiles: [],
      runningTasks: [],
      openPorts: [],
      recentCommandRuns: [],
      recentFailedCommandRuns: [
        {
          id: 'run-1',
          scope: 'workspace',
          command: 'bun run typecheck',
          cwd: '/repo/VelarOS-Desktop',
          startedAt: 1,
          finishedAt: 2,
          durationMs: 1,
          exitCode: 1,
          signal: null,
          timedOut: false,
          success: false,
          background: false,
          pid: null,
          logPath: null,
          stdoutPreview: '',
          stderrPreview: 'type error',
          truncated: false,
          status: 'failed',
          verification: {
            kind: 'typecheck',
            status: 'failed',
            issues: ['type error'],
          },
        },
      ],
      suggestedNextStep: '最近有失败命令，建议先查看最近一次失败输出。',
    },
    systemMetrics: {} as never,
    relatedProcesses: [],
    runningTasks: [],
    openPorts: [],
    recentLogs: [],
    risks: [],
    suggestedNextStep: '最近有失败命令，建议先查看最近一次失败输出。',
  }
}

test('AgentDevEnvironmentPromptHelper builds project-specific execution workflow', async () => {
  const helper = new AgentDevEnvironmentPromptHelper()
  const state = await helper.getDevEnvironmentPromptState(
    {
      sessionId: 'session-1',
      system: {
        summarizeCurrentDevEnvironment: async () => createSummary(),
      },
    } as never,
    createRoleResolution(),
    '/repo/VelarOS-Desktop'
  )

  assert.match(state.devEnvironmentContext ?? '', /当前开发环境判断/)
  assert.match(state.projectExecutionWorkflow ?? '', /当前项目执行流程/)
  assert.match(state.projectExecutionWorkflow ?? '', /VelarOS Desktop/)
  assert.match(state.projectExecutionWorkflow ?? '', /最近失败优先级最高/)
  assert.match(state.projectExecutionWorkflow ?? '', /推荐验证入口：check: bun run check/)
  assert.match(state.projectExecutionWorkflow ?? '', /代码修改路线/)
})

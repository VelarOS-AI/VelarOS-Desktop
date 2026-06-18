/**
 * @test-meta
 * title: 工作区工具中间件
 * summary: 工具 · 集合工具集合：工作区工具中间件的模式定义、执行与返回格式。
 * area: tools
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { test } from 'bun:test'

import { WorkspaceKernelToolNames as wsTool } from '@velaros/core/constants/workspaceToolNames'
import { createWorkspace, type WorkspaceKernel } from '@velaros/workspace'
import { installApprovalProvider } from '@velaros/workspace/velaros'

import { workspaceKernelTools } from '../../../main/tools/collections/workspace/Kernel.tool'
import type { ToolContext } from '../../../main/tools/ToolTypes'

function createToolContext(
  rootPath: string,
  kernel: WorkspaceKernel,
  workspaceSandbox?: ToolContext['workspaceSandbox']
): ToolContext {
  return {
    abortSignal: new AbortController().signal,
    codingSession: {
      getSnapshot: () => ({
        modifiedPaths: [],
        hasWorkspaceEdits: false,
        hasWorkspaceInspection: false,
        needsChangeInspection: false,
        needsVerificationCommand: false,
        reminderIssuedForCurrentEdits: false,
        latestVerificationStatus: null,
        activeVerificationFailure: null,
      }),
    },
    workspace: {
      getRootPath: () => rootPath,
      runInDirectory: async (_cwd: string, action: () => Promise<unknown>) => action(),
      kernel: async () => kernel,
      prepareMutationWorkspace: async () => ({
        approved: true,
        rootPath,
        authorizationScope: 'workspace',
        message: 'approved',
      }),
      getProjectInfo: async () => ({
        name: 'demo',
        version: '0.0.0',
        packageManager: 'bun',
        framework: 'react',
        language: 'typescript',
        scripts: ['test'],
        hasTests: true,
        hasBuild: false,
        hasLint: false,
        hasTypeCheck: false,
      }),
    },
    workspaceSandbox,
    system: {
      listWorkspaceRoots: () => [],
      canStartBackgroundCommands: () => false,
    },
    execution: null,
    getCurrentVisibleToolNames: () => [],
    setCurrentVisibleToolNames: () => undefined,
    getCurrentVisibleToolSurfaceProfile: () => null,
    setCurrentVisibleToolSurfaceProfiles: () => undefined,
  } as any
}

test('workspace middleware annotates sandboxed object results with source and execution roots', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-mw-sandbox-'))
  try {
    const sourceRoot = path.join(root, 'project')
    const sandboxRoot = path.join(root, 'project-sandbox')
    const kernel = await createWorkspace({ root: sandboxRoot })
    const ctx = createToolContext(sandboxRoot, kernel, {
      mode: 'primary',
      current: {
        id: 'sandbox-1',
        branchKey: 'sandbox-1',
        root: sandboxRoot,
        sourceRoot,
        sourceBranch: null,
        sessionId: 'session-1',
        ownerExecutionId: 'execution-1',
        ownerAgentId: null,
        ownerTaskId: null,
        parentSandboxId: null,
        baseCommit: 'base',
        baseFingerprint: {
          sourceRoot,
          sourceHead: 'head',
          baseCommit: 'base',
          pathHashes: {},
          capturedAt: Date.now(),
        },
        createdAt: Date.now(),
      },
      createChildSandbox: async () => {
        throw new Error('not needed')
      },
      writeBackSandbox: async () => {
        throw new Error('not needed')
      },
      cleanupSandbox: async () => undefined,
    })

    const result = await workspaceKernelTools[wsTool.status].execute({}, ctx)

    assert.equal((result as { root?: string }).root, sandboxRoot)
    assert.equal((result as { executionRoot?: string }).executionRoot, sandboxRoot)
    assert.equal((result as { sandboxRoot?: string }).sandboxRoot, sandboxRoot)
    assert.equal((result as { sourceRoot?: string }).sourceRoot, sourceRoot)
    assert.equal((result as { sandboxed?: boolean }).sandboxed, true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('workspace middleware normalizes kernel errors via runWorkspaceTool', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-mw-err-'))
  try {
    const kernel = await createWorkspace({ root })
    const ctx = createToolContext(root, kernel)
    const result = await workspaceKernelTools[wsTool.rollback].execute({ transactionId: 'missing-tx' }, ctx)
    assert.equal((result as { status?: string }).status, 'error')
    assert.match(String((result as { message?: string }).message), /未知事务|missing-tx/i)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('workspace middleware discovery preflight returns needs_model_review', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-mw-preflight-'))
  try {
    const kernel = await createWorkspace({ root })
    const ctx = createToolContext(root, kernel)
    const result = await workspaceKernelTools[wsTool.search].execute(
      {
        query: 'needle',
        path: '.',
        excludeGitignored: false,
      },
      ctx
    )
    assert.equal((result as { status?: string }).status, 'needs_model_review')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('workspace middleware apply transaction preflight uses kernel.getTransaction', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-mw-tx-'))
  try {
    const kernel = await createWorkspace({ root })
    const prepared = await kernel.prepareEdit({
      operations: [
        {
          operation: {
            type: 'create_file',
            path: '.env',
            content: 'SECRET=demo\n',
          },
        },
      ],
    })
    const tx = kernel.getTransaction(prepared.transactionId)
    assert.ok(tx)
    assert.equal(tx?.transactionId, prepared.transactionId)

    const ctx = createToolContext(root, kernel)
    const result = await workspaceKernelTools[wsTool.applyEdit].execute(
      { transactionId: prepared.transactionId },
      ctx
    )
    assert.equal((result as { status?: string }).status, 'needs_model_review')
    assert.ok(Array.isArray((result as { advisories?: unknown[] }).advisories))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('workspace middleware approval returns a skipped result when execution API is unavailable', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-mw-no-execution-'))
  try {
    const kernel = await createWorkspace({ root })
    installApprovalProvider(kernel)
    const prepared = await kernel.prepareEdit({
      operations: [
        {
          operation: {
            type: 'create_file',
            path: 'src/a.ts',
            content: 'export const a = 1\n',
          },
        },
      ],
    })

    const ctx = createToolContext(root, kernel)
    const result = await workspaceKernelTools[wsTool.applyEdit].execute(
      { transactionId: prepared.transactionId, confirmRisk: true },
      ctx
    )

    assert.equal((result as { skipped?: boolean }).skipped, true)
    assert.match(String((result as { message?: string }).message), /不支持工作区写入审批/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

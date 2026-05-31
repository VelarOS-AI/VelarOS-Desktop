/**
 * @test-meta
 * title: 工作区提交编辑工具
 * summary: 工具 · 集合工具集合：工作区提交编辑工具的模式定义、执行与返回格式。
 * area: tools
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { test } from 'bun:test'

import { createWorkspace, validationPlugin, type WorkspaceKernel } from '@velaros/workspace'

import { workspaceEditTools } from '../../../main/tools/collections/workspace/Collection'
import type { ToolContext } from '../../../main/tools/ToolTypes'

function createToolContext(rootPath: string, kernel: WorkspaceKernel): ToolContext {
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
      runInDirectory: async (_path: string, action: () => Promise<unknown>) => action(),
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

test('commit_edit skips Prettier and ESLint by default', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-commit-edit-tools-'))
  try {
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(path.join(root, 'src/demo.ts'), 'export const value = 1\n')
    let commandCalls = 0
    const kernel = await createWorkspace({
      root,
      plugins: [validationPlugin({ prettier: true, eslint: true })],
      providers: {
        command: {
          run() {
            commandCalls += 1
            return { exitCode: 0, stdout: '', stderr: '' }
          },
        },
      },
    })
    const ctx = createToolContext(root, kernel)

    const result = (await workspaceEditTools.velaros_workspace_commit_edit.execute(
      {
        autoApply: true,
        autoFix: true,
        split: 'auto',
        operations: [
          {
            operation: {
              type: 'replace_text',
              path: 'src/demo.ts',
              oldText: '1',
              newText: '2',
            },
          },
        ],
      },
      ctx
    )) as { applied?: boolean; deferredFinalizerChecks?: string[] }

    assert.equal(commandCalls, 0)
    assert.equal(result.applied, true)
    assert.deepEqual(result.deferredFinalizerChecks, ['external.prettier', 'external.eslint'])
    assert.equal(await readFile(path.join(root, 'src/demo.ts'), 'utf8'), 'export const value = 2\n')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

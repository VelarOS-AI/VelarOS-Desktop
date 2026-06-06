/**
 * @test-meta
 * title: 工作区重构工具事务
 * summary: 工具 · 工作区重构：约束旧重构工具进入 workspace kernel 时携带完整编辑路径。
 * area: tools
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { test } from 'bun:test'

import type { WorkspaceSearchMatch } from '@velaros/core/types'
import { createWorkspace, type WorkspaceKernel } from '@velaros/workspace'

import { ideRefactorTools } from '../../../main/tools/collections/workspace/Refactor.tool'
import type { ToolContext } from '../../../main/tools/ToolTypes'

type RecordedOperation = {
  operation: {
    path?: string
    type?: string
  }
}

function createExecutionStub(): NonNullable<ToolContext['execution']> {
  return {
    executionId: 'execution-refactor-test',
    awaitConfirmation: async () => undefined,
    awaitConfirmationDecision: async () => ({ approved: true, message: null }),
    awaitUserInput: async () => '',
  } as unknown as NonNullable<ToolContext['execution']>
}

function createToolContext(
  rootPath: string,
  kernel: WorkspaceKernel,
  matches: WorkspaceSearchMatch[]
): ToolContext {
  return {
    abortSignal: new AbortController().signal,
    workspace: {
      getRootPath: () => rootPath,
      runInDirectory: async (_cwd: string, action: () => Promise<unknown>) => action(),
      kernel: async () => kernel,
      searchInFiles: async () => matches,
      prepareMutationWorkspace: async () => ({
        approved: true,
        rootPath,
        authorizationScope: 'workspace',
        message: 'approved',
      }),
    },
    system: {
      listWorkspaceRoots: () => [],
      canStartBackgroundCommands: () => false,
    },
    execution: createExecutionStub(),
    getCurrentVisibleToolNames: () => [],
    setCurrentVisibleToolNames: () => undefined,
    getCurrentVisibleToolSurfaceProfile: () => null,
    setCurrentVisibleToolSurfaceProfiles: () => undefined,
  } as unknown as ToolContext
}

async function withWorkspace<T>(run: (root: string, kernel: WorkspaceKernel) => Promise<T>): Promise<T> {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-refactor-tool-'))
  try {
    const kernel = await createWorkspace({ root })
    return await run(root, kernel)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('search_replace_in_files sends replace_text operations with a concrete path', async () => {
  await withWorkspace(async (root, kernel) => {
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(path.join(root, 'src/a.ts'), 'const beforeName = 1\n')
    const ctx = createToolContext(root, kernel, [
      { path: 'src/a.ts', line: 1, column: 7, excerpt: 'const beforeName = 1' },
    ])
    const preparedOperations: unknown[] = []
    const originalPrepareEdit = kernel.prepareEdit.bind(kernel)
    kernel.prepareEdit = ((input: Parameters<typeof kernel.prepareEdit>[0]) => {
      preparedOperations.push(...input.operations)
      return originalPrepareEdit(input)
    }) as typeof kernel.prepareEdit

    await ideRefactorTools.search_replace_in_files.execute(
      { search: 'beforeName', replace: 'afterName', dryRun: false },
      ctx
    )

    assert.deepEqual(
      (preparedOperations as RecordedOperation[]).map((item) => item.operation.path),
      ['src/a.ts']
    )
  })
})

test('rename_symbol sends replace_text operations with a concrete path', async () => {
  await withWorkspace(async (root, kernel) => {
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(path.join(root, 'src/a.ts'), 'const BeforeName = 1\n')
    const ctx = createToolContext(root, kernel, [
      { path: 'src/a.ts', line: 1, column: 7, excerpt: 'const BeforeName = 1' },
    ])
    const preparedOperations: unknown[] = []
    const originalPrepareEdit = kernel.prepareEdit.bind(kernel)
    kernel.prepareEdit = ((input: Parameters<typeof kernel.prepareEdit>[0]) => {
      preparedOperations.push(...input.operations)
      return originalPrepareEdit(input)
    }) as typeof kernel.prepareEdit

    await ideRefactorTools.rename_symbol.execute(
      { oldName: 'BeforeName', newName: 'AfterName', dryRun: false },
      ctx
    )

    assert.deepEqual(
      (preparedOperations as RecordedOperation[]).map((item) => item.operation.path),
      ['src/a.ts']
    )
  })
})

test('move_file sends import update replace_text operations with a concrete path', async () => {
  await withWorkspace(async (root, kernel) => {
    await mkdir(path.join(root, 'src/core'), { recursive: true })
    await writeFile(path.join(root, 'src/a.ts'), 'export const value = 1\n')
    await writeFile(path.join(root, 'src/b.ts'), "import { value } from './a'\n")
    const ctx = createToolContext(root, kernel, [
      { path: 'src/b.ts', line: 1, column: 24, excerpt: "import { value } from './a'" },
    ])
    const preparedOperations: unknown[] = []
    const originalPrepareEdit = kernel.prepareEdit.bind(kernel)
    kernel.prepareEdit = ((input: Parameters<typeof kernel.prepareEdit>[0]) => {
      preparedOperations.push(...input.operations)
      return originalPrepareEdit(input)
    }) as typeof kernel.prepareEdit

    await ideRefactorTools.move_file.execute(
      { fromPath: 'src/a.ts', toPath: 'src/core/a.ts', updateImports: true, dryRun: false },
      ctx
    )

    const replacePaths = preparedOperations
      .map((item) => (item as RecordedOperation).operation)
      .filter((operation) => operation.type === 'replace_text')
      .map((operation) => operation.path)
    assert.deepEqual(replacePaths, ['src/b.ts'])
  })
})

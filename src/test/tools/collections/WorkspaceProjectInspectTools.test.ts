/**
 * @test-meta
 * title: Workspace project inspect tools
 * summary: 工具 · get_project_info 在 sandbox 下可按 sourceRoot cwd 读取源项目画像。
 * area: tools
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'

import { test } from 'bun:test'

import { codingProjectInspectTools } from '../../../main/tools/collections/workspace/ProjectInspect.tool'

test('get_project_info reads sourceRoot project info when cwd points at sandbox source root', async () => {
  const sourceRoot = '/repo/source'
  const sandboxRoot = '/repo/.velaros-sandbox-worktrees/sandbox-1'
  const kernelReads: string[] = []

  const result = await codingProjectInspectTools.get_project_info.execute({ cwd: sourceRoot }, {
    abortSignal: new AbortController().signal,
    workspaceSandbox: {
      current: {
        id: 'sandbox-1',
        root: sandboxRoot,
        sourceRoot,
      },
    },
    workspace: {
      getRootPath: () => sandboxRoot,
      getProjectInfo: async () => ({
        name: null,
        version: null,
        packageManager: null,
        framework: null,
        language: 'unknown',
        scripts: [],
        hasTests: false,
        hasBuild: false,
        hasLint: false,
        hasTypeCheck: false,
      }),
      getProjectInfoForRoot: async (rootPath: string) => {
        assert.equal(rootPath, sourceRoot)
        return {
          name: 'agent-test',
          version: '1.0.0',
          packageManager: 'npm',
          framework: null,
          language: 'typescript',
          scripts: ['test'],
          hasTests: true,
          hasBuild: false,
          hasLint: false,
          hasTypeCheck: false,
        }
      },
      kernelForRoot: async (rootPath: string) => {
        assert.equal(rootPath, sourceRoot)
        return {
          read: async ({ path }: { path: string }) => {
            kernelReads.push(resolve(rootPath, path))
            if (path === 'package.json') {
              return {
                content: JSON.stringify({
                  scripts: { test: 'bun test' },
                  devDependencies: { typescript: '^5.0.0' },
                }),
                snapshot: { exists: true, isDirectory: false },
              }
            }
            if (path === 'tsconfig.json') {
              return {
                content: JSON.stringify({ compilerOptions: { strict: true } }),
                snapshot: { exists: true, isDirectory: false },
              }
            }
            return { content: '', snapshot: { exists: false, isDirectory: false } }
          },
        }
      },
      runInDirectory: async () => {
        throw new Error('get_project_info should not route sourceRoot cwd through sandbox runInDirectory')
      },
    },
  } as any)

  assert.equal((result as any).rootPath, sourceRoot)
  assert.equal((result as any).executionRoot, sandboxRoot)
  assert.equal((result as any).sourceRoot, sourceRoot)
  assert.equal((result as any).name, 'agent-test')
  assert.equal((result as any).language, 'typescript')
  assert.ok(kernelReads.some((path) => path.endsWith('/package.json')))
})

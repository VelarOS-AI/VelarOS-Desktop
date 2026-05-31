/**
 * @test-meta
 * title: 浏览器工作区提示词辅助逻辑
 * summary: 主进程 · 智能体：验证浏览器工作区提示词辅助逻辑的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { summarizeBrowserWorkspaceAssets } from '@velaros/agent-runtime'

const browserContext = {
  url: 'https://example.com/dashboard',
  workspaceRoot: '/tmp/session/.velaros-browser/example-com',
}

test('BrowserWorkspaceAssetPromptHelper groups standard browser artifacts', async () => {
  const summary = await summarizeBrowserWorkspaceAssets(
    {
      listFiles: async (options) => {
        switch (options?.path) {
          case 'pages':
            return [
              {
                path: '/tmp/session/.velaros-browser/example-com/pages/home.json',
                type: 'file',
              },
            ]
          case 'recipes':
            return [
              {
                path: '/tmp/session/.velaros-browser/example-com/recipes/login-flow.json',
                type: 'file',
              },
            ]
          default:
            return []
        }
      },
    },
    browserContext
  )

  assert.deepEqual(summary?.groups.map((group) => group.kind), ['page', 'recipe'])
  assert.deepEqual(summary?.groups[0]?.paths, ['pages/home.json'])
  assert.deepEqual(summary?.groups[1]?.paths, ['recipes/login-flow.json'])
})

test('BrowserWorkspaceAssetPromptHelper ignores missing artifact directories', async () => {
  const summary = await summarizeBrowserWorkspaceAssets(
    {
      listFiles: async (options) => {
        if (options?.path === 'runs') {
          return [
            {
              path: '/tmp/session/.velaros-browser/example-com/runs/latest.json',
              type: 'file',
            },
          ]
        }

        throw new Error('missing directory')
      },
    },
    browserContext
  )

  assert.deepEqual(summary?.groups.map((group) => group.kind), ['run'])
})

test('BrowserWorkspaceAssetPromptHelper returns null when no reusable artifacts exist', async () => {
  const summary = await summarizeBrowserWorkspaceAssets(
    {
      listFiles: async () => [],
    },
    browserContext
  )

  assert.equal(summary, null)
})

/**
 * @test-meta
 * title: 工具结果副作用
 * summary: 主进程 · 智能体：验证工具结果元数据只依据当前工具协议推导副作用。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  isWorkspaceFileMutationTool,
  resolveToolResultMeta,
} from '@velaros/agent-runtime'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'

test('tool result effects treat current workspace kernel mutation tools as file changes', () => {
  assert.equal(isWorkspaceFileMutationTool(WorkspaceKernelToolNames.applyEdit), true)

  const meta = resolveToolResultMeta(WorkspaceKernelToolNames.applyEdit, {
    changed: true,
    changedFiles: ['src/main/example.ts'],
  })

  assert.equal(meta.effects.workspaceRefresh, true)
  assert.equal(meta.effects.fileChanged, true)
})

test('tool result effects ignore retired workspace file mutation tool names', () => {
  assert.equal(isWorkspaceFileMutationTool('write_file'), false)

  const meta = resolveToolResultMeta('write_file', {
    changed: true,
    changedFiles: ['src/main/example.ts'],
  })

  assert.deepEqual(meta.effects, {})
})

test('workspace_roots results are read-only and do not refresh workspace state', () => {
  const listMeta = resolveToolResultMeta('workspace_roots', {
    action: 'list',
    roots: [{ path: '/repo', active: true, source: 'project' }],
    activeRoot: '/repo',
  })
  const legacySwitchMeta = resolveToolResultMeta('workspace_roots', {
    action: 'switch',
    approved: true,
    switched: true,
  })

  assert.deepEqual(listMeta.effects, {})
  assert.deepEqual(legacySwitchMeta.effects, {})
})

test('browser aggregate file effects distinguish read-only and write results', () => {
  const readMeta = resolveToolResultMeta('browser_files', {
    path: 'recipes/login.json',
    content: '{}',
    totalLines: 1,
    returnedChars: 2,
  })
  const writeMeta = resolveToolResultMeta('browser_files', {
    path: '/tmp/browser-workspace/recipes/login.json',
    bytes: 2,
    created: true,
  })
  const artifactMeta = resolveToolResultMeta('browser_files', {
    artifact: { relativePath: 'pages/home.json' },
  })

  assert.deepEqual(readMeta.effects, {})
  assert.equal(writeMeta.effects.workspaceRefresh, true)
  assert.equal(writeMeta.effects.browserContextChanged, true)
  assert.equal(artifactMeta.effects.workspaceRefresh, true)
  assert.equal(artifactMeta.effects.browserContextChanged, true)
})

test('browser aggregate recipe effects keep previews read-only but mark real runs', () => {
  const previewMeta = resolveToolResultMeta('browser_recipe', {
    path: 'recipes/login.json',
    summary: { readyStepCount: 2 },
  })
  const dryRunMeta = resolveToolResultMeta('browser_recipe', {
    dryRun: true,
    executedStepCount: 0,
    runArtifact: null,
  })
  const realRunMeta = resolveToolResultMeta('browser_recipe', {
    dryRun: false,
    executedStepCount: 2,
    runArtifact: { relativePath: 'runs/login.json' },
  })

  assert.deepEqual(previewMeta.effects, {})
  assert.deepEqual(dryRunMeta.effects, {})
  assert.equal(realRunMeta.effects.workspaceRefresh, true)
  assert.equal(realRunMeta.effects.browserContextChanged, true)
})

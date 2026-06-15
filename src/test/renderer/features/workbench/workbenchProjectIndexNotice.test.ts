/**
 * @test-meta
 * title: Workbench 项目代码图谱提示
 * summary: 渲染层 · Workbench：验证 CodeGraph 未构建原因会转换为全局提示。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { WorkbenchProjectAiIndexStatus } from '@velaros/core/types'

import { getWorkbenchProjectAiIndexNotice } from '../../../../renderer/src/features/workbench/models/project/workbenchProjectIndexNotice'

function baseStatus(
  patch: Partial<WorkbenchProjectAiIndexStatus>
): WorkbenchProjectAiIndexStatus {
  return {
    projectRoot: '/repo',
    projectId: 'workspace-project:test',
    projectName: 'repo',
    status: 'ready',
    phase: 'ready',
    memoryId: null,
    indexedAt: 1_000,
    startedAt: 900,
    updatedAt: 1_000,
    scannedFiles: 10,
    indexedFiles: 8,
    skippedFiles: 2,
    error: null,
    packageName: null,
    packageManager: null,
    keyFileCount: 0,
    likelyCommandCount: 0,
    sourceRootCount: 0,
    languages: [],
    ...patch,
  }
}

test('project index notice warns when CodeGraph provider is unavailable', () => {
  const notice = getWorkbenchProjectAiIndexNotice(
    baseStatus({
      codeIndex: {
        providerId: 'codegraph',
        providerLabel: 'CodeGraph',
        version: null,
        initialized: false,
        indexing: false,
        watching: false,
        fileCount: 10,
        nodeCount: 0,
        edgeCount: 0,
        frameworks: [],
        backend: null,
        journalMode: null,
        pendingFileCount: 0,
        lastError: '本地 CodeGraph 平台包未安装。',
      },
    })
  )

  assert.equal(notice?.severity, 'warning')
  assert.equal(notice?.titleKey, 'workbench.aiIndexCodeGraphNotBuiltNotice')
  assert.equal(notice?.description, '本地 CodeGraph 平台包未安装。')
})

test('project index notice warns when CodeGraph is skipped for incomplete projects', () => {
  const notice = getWorkbenchProjectAiIndexNotice(
    baseStatus({
      codeIndex: {
        providerId: 'codegraph',
        providerLabel: 'CodeGraph',
        version: null,
        initialized: false,
        indexing: false,
        watching: false,
        fileCount: 1,
        nodeCount: 0,
        edgeCount: 0,
        frameworks: [],
        backend: null,
        journalMode: null,
        pendingFileCount: 0,
        lastError: null,
        skipped: true,
      },
    })
  )

  assert.equal(notice?.severity, 'warning')
  assert.equal(notice?.titleKey, 'workbench.aiIndexCodeGraphSkippedNotice')
})

test('project index notice stays silent after CodeGraph is initialized', () => {
  const notice = getWorkbenchProjectAiIndexNotice(
    baseStatus({
      codeIndex: {
        providerId: 'codegraph',
        providerLabel: 'CodeGraph',
        version: '0.9.7',
        initialized: true,
        indexing: false,
        watching: true,
        fileCount: 10,
        nodeCount: 20,
        edgeCount: 6,
        frameworks: ['typescript'],
        backend: 'node-sqlite',
        journalMode: 'wal',
        pendingFileCount: 0,
        lastError: null,
      },
    })
  )

  assert.equal(notice, null)
})

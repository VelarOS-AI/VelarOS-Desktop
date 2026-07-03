/**
 * @test-meta
 * title: Workbench 工程解析
 * summary: 渲染层 · Workbench：验证 workspace root 打开 Workbench 时复用收藏工程或生成临时工程。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveWorkbenchProjectForRootPath } from '@/features/workbench/models/project/workbenchProjectResolution'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'

function makeProject(id: string, rootPath: string): WorkbenchProject {
  return {
    id,
    name: rootPath.split('/').at(-1) || rootPath,
    rootPath,
    createdAt: 100,
    lastOpenedAt: null,
    pinned: false,
  }
}

test('resolveWorkbenchProjectForRootPath reuses an existing root and marks it opened', () => {
  const existing = makeProject('project-existing', '/repo/demo')
  const result = resolveWorkbenchProjectForRootPath('/repo/demo/', [existing], 200)

  assert.equal(result.created, false)
  assert.equal(result.project.id, existing.id)
  assert.equal(result.projects.length, 1)
  assert.equal(result.projects[0]?.lastOpenedAt, 200)
})

test('resolveWorkbenchProjectForRootPath creates a transient project without appending a new root', () => {
  const existing = makeProject('project-existing', '/repo/demo')
  const result = resolveWorkbenchProjectForRootPath('/repo/new-app', [existing], 300)

  assert.equal(result.created, true)
  assert.equal(result.project.rootPath, '/repo/new-app')
  assert.equal(result.project.lastOpenedAt, 300)
  assert.equal(result.projects.length, 1)
  assert.equal(result.projects[0]?.id, existing.id)
})

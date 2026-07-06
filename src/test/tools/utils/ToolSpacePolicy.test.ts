/**
 * @test-meta
 * title: Tool space policy
 * summary: Tools · Utility: verifies central workspace/tool-space category rules.
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  canUseToolCategoryInSpace,
  expandToolSpaceCategoryList,
  getDefaultToolCategoriesForSpace,
  getToolCategoriesDisabledBySpaceSwitch,
  getToolSpaceCategoryRule,
  isToolCategoryHiddenByWorkspaceIsolation,
} from '@velaros/core/constants/toolSpacePolicy'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

test('isToolCategoryHiddenByWorkspaceIsolation isolates peer workspaces symmetrically', () => {
  const { Project, Browser, System } = WorkspaceSpaceKind
  const hidden = (categoryId: Parameters<typeof isToolCategoryHiddenByWorkspaceIsolation>[0], space: WorkspaceSpaceKind) =>
    isToolCategoryHiddenByWorkspaceIsolation(categoryId, {
      activeSpace: space,
      hasProjectWorkspace: space === Project,
    })

  // 项目工作区：系统类(system-control/office/computer-control)与浏览器类隐藏；项目类与共享保留。
  assert.equal(hidden('system-control', Project), true)
  assert.equal(hidden('office', Project), true)
  assert.equal(hidden('browser', Project), true)
  assert.equal(hidden('workspace-inspect', Project), false)
  assert.equal(hidden('code-intelligence', Project), false)
  assert.equal(hidden('general', Project), false)
  assert.equal(hidden('web', Project), false)
  assert.equal(hidden('memory', Project), false)

  // 系统工作区：项目类(workspace-*/code-intelligence/虚拟 workspace)与浏览器类隐藏；系统类与共享保留。
  assert.equal(hidden('workspace-inspect', System), true)
  assert.equal(hidden('workspace', System), true)
  assert.equal(hidden('code-intelligence', System), true)
  assert.equal(hidden('browser', System), true)
  assert.equal(hidden('system-control', System), false)
  assert.equal(hidden('office', System), false)
  assert.equal(hidden('general', System), false)

  // 定时任务管理归系统工作区：仅系统空间可见，项目/浏览器空间完全隔离。
  assert.equal(hidden('scheduling', System), false)
  assert.equal(hidden('scheduling', Project), true)
  assert.equal(hidden('scheduling', Browser), true)

  // 浏览器工作区：项目类与系统类隐藏；浏览器类与共享保留。
  assert.equal(hidden('workspace-inspect', Browser), true)
  assert.equal(hidden('system-control', Browser), true)
  assert.equal(hidden('browser', Browser), false)
  assert.equal(hidden('general', Browser), false)
  assert.equal(hidden('memory', Browser), false)
})

test('ToolSpacePolicy classifies category ownership and tiers centrally', () => {
  assert.deepEqual(getToolSpaceCategoryRule('office'), {
    categoryId: 'office',
    scope: 'system',
    tier: 'space-extension',
    parentCategoryId: 'system-control',
  })
  assert.deepEqual(getToolSpaceCategoryRule('code-intelligence'), {
    categoryId: 'code-intelligence',
    scope: 'project',
    tier: 'space-extension',
    requiresProjectRoot: true,
    parentCategoryId: 'workspace',
  })
  assert.deepEqual(getToolSpaceCategoryRule('web'), {
    categoryId: 'web',
    scope: 'shared',
    tier: 'on-demand',
    deniedIn: [WorkspaceSpaceKind.Browser],
  })
  assert.deepEqual(getToolSpaceCategoryRule('scheduling'), {
    categoryId: 'scheduling',
    scope: 'system',
    tier: 'space-extension',
    parentCategoryId: 'system-control',
  })
})

test('ToolSpacePolicy enforces system project browser boundaries', () => {
  assert.deepEqual(
    canUseToolCategoryInSpace('office', {
      activeSpace: WorkspaceSpaceKind.System,
      hasProjectWorkspace: false,
    }),
    { allowed: true, reason: null }
  )
  assert.deepEqual(
    canUseToolCategoryInSpace('office', {
      activeSpace: WorkspaceSpaceKind.Project,
      hasProjectWorkspace: true,
    }),
    { allowed: false, reason: 'space-mismatch' }
  )
  assert.deepEqual(
    canUseToolCategoryInSpace('code-intelligence', {
      activeSpace: WorkspaceSpaceKind.Project,
      hasProjectWorkspace: true,
    }),
    { allowed: true, reason: null }
  )
  assert.deepEqual(
    canUseToolCategoryInSpace('code-intelligence', {
      activeSpace: WorkspaceSpaceKind.System,
      hasProjectWorkspace: true,
    }),
    { allowed: false, reason: 'space-mismatch' }
  )
  assert.deepEqual(
    canUseToolCategoryInSpace('web', {
      activeSpace: WorkspaceSpaceKind.Browser,
      hasProjectWorkspace: false,
    }),
    { allowed: false, reason: 'space-denied' }
  )
  assert.deepEqual(
    canUseToolCategoryInSpace('memory', {
      activeSpace: WorkspaceSpaceKind.Browser,
      hasProjectWorkspace: false,
    }),
    { allowed: true, reason: null }
  )
})

test('ToolSpacePolicy derives default categories and switch disable sets', () => {
  assert.deepEqual(
    getDefaultToolCategoriesForSpace(WorkspaceSpaceKind.System, { includeShared: false }),
    ['system-control']
  )
  assert.deepEqual(
    getDefaultToolCategoriesForSpace(WorkspaceSpaceKind.Project, { includeShared: false }),
    ['workspace-inspect', 'workspace-edit', 'workspace-execute']
  )
  assert.deepEqual(
    getDefaultToolCategoriesForSpace(WorkspaceSpaceKind.Browser, { includeShared: false }),
    ['browser']
  )

  assert.deepEqual(getToolCategoriesDisabledBySpaceSwitch(WorkspaceSpaceKind.System), [
    'browser',
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
    'code-intelligence',
  ])
  assert.deepEqual(getToolCategoriesDisabledBySpaceSwitch(WorkspaceSpaceKind.Project), [
    'browser',
    'office',
    'system-control',
    'computer-control',
    'scheduling',
  ])
  assert.deepEqual(getToolCategoriesDisabledBySpaceSwitch(WorkspaceSpaceKind.Browser), [
    'web',
    'office',
    'system-control',
    'computer-control',
    'scheduling',
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
    'code-intelligence',
  ])
})

test('ToolSpacePolicy expands virtual workspace through the same rule table', () => {
  assert.deepEqual(expandToolSpaceCategoryList(['general', 'workspace', 'workspace-edit']), [
    'general',
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
  ])
  assert.deepEqual(
    canUseToolCategoryInSpace('workspace', {
      activeSpace: WorkspaceSpaceKind.Project,
      hasProjectWorkspace: true,
    }),
    { allowed: false, reason: 'virtual-category' }
  )
})

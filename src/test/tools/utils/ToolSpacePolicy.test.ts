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
} from '@velaros/core/constants/toolSpacePolicy'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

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
  ])
  assert.deepEqual(getToolCategoriesDisabledBySpaceSwitch(WorkspaceSpaceKind.Browser), [
    'web',
    'office',
    'system-control',
    'computer-control',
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

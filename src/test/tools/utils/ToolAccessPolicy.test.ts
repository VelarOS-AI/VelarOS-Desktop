/**
 * @test-meta
 * title: 工具访问策略
 * summary: 工具 · 辅助：验证工具访问策略的核心行为与回归场景。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { decideToolCategoryAccess, isToolCategoryAvailable } from '@velaros/agent-runtime'

test('ToolAccessPolicy isolates workspace and system categories in browser mode', () => {
  assert.deepEqual(
    decideToolCategoryAccess('workspace-edit', {
      roleId: 'coder',
      browserModeActive: true,
      hasWorkspaceRoot: true,
    }),
    {
      allowed: false,
      reason: 'browser-mode-isolation',
    }
  )
  assert.equal(
    isToolCategoryAvailable('browser', {
      roleId: 'coder',
      browserModeActive: true,
      hasWorkspaceRoot: true,
    }),
    true
  )
})

test('ToolAccessPolicy isolates workspace and system categories for solo browser mode', () => {
  assert.deepEqual(
    decideToolCategoryAccess('workspace-edit', {
      roleId: 'solo-agent',
      browserModeActive: true,
      hasWorkspaceRoot: true,
    }),
    {
      allowed: false,
      reason: 'browser-mode-isolation',
    }
  )
  assert.deepEqual(
    decideToolCategoryAccess('system-control', {
      roleId: 'solo-agent',
      browserModeActive: true,
      hasWorkspaceRoot: true,
    }),
    {
      allowed: false,
      reason: 'browser-mode-isolation',
    }
  )
})

test('ToolAccessPolicy keeps browser isolation ahead of missing workspace reasons', () => {
  assert.deepEqual(
    decideToolCategoryAccess('workspace-edit', {
      roleId: 'solo-agent',
      browserModeActive: true,
      hasWorkspaceRoot: false,
    }),
    {
      allowed: false,
      reason: 'browser-mode-isolation',
    }
  )
})

test('ToolAccessPolicy still requires workspace root for workspace categories', () => {
  assert.deepEqual(
    decideToolCategoryAccess('workspace-inspect', {
      roleId: 'solo-agent',
      browserModeActive: false,
      hasWorkspaceRoot: false,
    }),
    {
      allowed: false,
      reason: 'missing-workspace',
    }
  )
  assert.deepEqual(
    decideToolCategoryAccess('workspace', {
      roleId: 'solo-agent',
      browserModeActive: false,
      hasWorkspaceRoot: false,
    }),
    {
      allowed: false,
      reason: 'missing-workspace',
    }
  )
})

test('ToolAccessPolicy enforces category space extensions', () => {
  assert.deepEqual(
    decideToolCategoryAccess('office', {
      roleId: 'solo-agent',
      browserModeActive: false,
      hasWorkspaceRoot: false,
    }),
    {
      allowed: true,
      reason: null,
    }
  )
  assert.deepEqual(
    decideToolCategoryAccess('office', {
      roleId: 'solo-agent',
      browserModeActive: false,
      hasWorkspaceRoot: true,
    }),
    {
      allowed: false,
      reason: 'workspace-space-isolation',
    }
  )
  assert.deepEqual(
    decideToolCategoryAccess('code-intelligence', {
      roleId: 'solo-agent',
      browserModeActive: false,
      hasWorkspaceRoot: true,
    }),
    {
      allowed: true,
      reason: null,
    }
  )
  assert.deepEqual(
    decideToolCategoryAccess('web', {
      roleId: 'solo-agent',
      browserModeActive: true,
      hasWorkspaceRoot: false,
    }),
    {
      allowed: false,
      reason: 'browser-mode-isolation',
    }
  )
})

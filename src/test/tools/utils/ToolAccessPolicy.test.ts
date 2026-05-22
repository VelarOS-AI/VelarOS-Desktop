import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  decideToolCategoryAccess,
  isToolCategoryAvailable,
} from '@velaros/agent-runtime'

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

test('ToolAccessPolicy keeps all categories available for solo browser mode', () => {
  assert.equal(
    isToolCategoryAvailable('workspace-edit', {
      roleId: 'solo-agent',
      browserModeActive: true,
      hasWorkspaceRoot: true,
    }),
    true
  )
  assert.equal(
    isToolCategoryAvailable('system-control', {
      roleId: 'solo-agent',
      browserModeActive: true,
      hasWorkspaceRoot: true,
    }),
    true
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
})

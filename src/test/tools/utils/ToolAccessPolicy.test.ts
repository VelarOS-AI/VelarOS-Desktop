import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decideToolCategoryAccess,
  isToolCategoryAvailable,
} from '../../../main/tools/utils/ToolAccessPolicy'

function withSelfIterationTargetLockdown<T>(fn: () => T): T {
  const previous = process.env.VELAROS_SELF_ITERATION_TARGET_LOCKDOWN
  process.env.VELAROS_SELF_ITERATION_TARGET_LOCKDOWN = '1'
  try {
    return fn()
  } finally {
    if (previous === undefined) {
      delete process.env.VELAROS_SELF_ITERATION_TARGET_LOCKDOWN
    } else {
      process.env.VELAROS_SELF_ITERATION_TARGET_LOCKDOWN = previous
    }
  }
}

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

test('ToolAccessPolicy keeps all categories available for single-model browser mode', () => {
  assert.equal(
    isToolCategoryAvailable('workspace-edit', {
      roleId: 'single-model-agent',
      browserModeActive: true,
      hasWorkspaceRoot: true,
    }),
    true
  )
  assert.equal(
    isToolCategoryAvailable('system-control', {
      roleId: 'single-model-agent',
      browserModeActive: true,
      hasWorkspaceRoot: true,
    }),
    true
  )
})

test('ToolAccessPolicy still requires workspace root for workspace categories', () => {
  assert.deepEqual(
    decideToolCategoryAccess('workspace-inspect', {
      roleId: 'single-model-agent',
      browserModeActive: false,
      hasWorkspaceRoot: false,
    }),
    {
      allowed: false,
      reason: 'missing-workspace',
    }
  )
})

test('ToolAccessPolicy blocks process-capable categories inside self-iteration targets', () => {
  withSelfIterationTargetLockdown(() => {
    assert.deepEqual(
      decideToolCategoryAccess('workspace-execute', {
        roleId: 'single-model-agent',
        browserModeActive: false,
        hasWorkspaceRoot: true,
      }),
      {
        allowed: false,
        reason: 'self-iteration-target-lockdown',
      }
    )
    assert.deepEqual(
      decideToolCategoryAccess('system-control', {
        roleId: 'single-model-agent',
        browserModeActive: false,
        hasWorkspaceRoot: true,
      }),
      {
        allowed: false,
        reason: 'self-iteration-target-lockdown',
      }
    )
    assert.equal(
      isToolCategoryAvailable('workspace-inspect', {
        roleId: 'single-model-agent',
        browserModeActive: false,
        hasWorkspaceRoot: true,
      }),
      true
    )
  })
})

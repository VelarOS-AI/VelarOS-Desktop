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

function withRuntimeTargetLockdown<T>(fn: () => T): T {
  const previous = process.env.VELAROS_RUNTIME_TARGET_LOCKDOWN
  process.env.VELAROS_RUNTIME_TARGET_LOCKDOWN = '1'
  try {
    return fn()
  } finally {
    if (previous === undefined) {
      delete process.env.VELAROS_RUNTIME_TARGET_LOCKDOWN
    } else {
      process.env.VELAROS_RUNTIME_TARGET_LOCKDOWN = previous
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

test('ToolAccessPolicy lets targets verify in workspace but blocks system control', () => {
  withSelfIterationTargetLockdown(() => {
    assert.deepEqual(
      decideToolCategoryAccess('workspace-execute', {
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
      decideToolCategoryAccess('system-control', {
        roleId: 'solo-agent',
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
        roleId: 'solo-agent',
        browserModeActive: false,
        hasWorkspaceRoot: true,
      }),
      true
    )
  })
})

test('ToolAccessPolicy supports generic runtime target lockdown', () => {
  withRuntimeTargetLockdown(() => {
    assert.deepEqual(
      decideToolCategoryAccess('system-control', {
        roleId: 'solo-agent',
        browserModeActive: false,
        hasWorkspaceRoot: true,
      }),
      {
        allowed: false,
        reason: 'self-iteration-target-lockdown',
      }
    )
    assert.equal(
      isToolCategoryAvailable('workspace-execute', {
        roleId: 'solo-agent',
        browserModeActive: false,
        hasWorkspaceRoot: true,
      }),
      true
    )
  })
})

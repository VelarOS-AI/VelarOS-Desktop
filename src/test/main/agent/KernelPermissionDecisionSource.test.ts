/**
 * @test-meta
 * title: Kernel 权限决策源
 * summary: 主进程 · Agent：验证未接生产线的 KernelPermissionPolicy 不再作为并行权限契约保留。
 * area: main
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

test('kernel permission decisions keep ToolExecutionPolicy as the only production source', () => {
  const root = process.cwd()
  const kernelPolicyPath = resolve(root, 'packages/agent-runtime/src/kernel/permission-policy.ts')
  const kernelIndexSource = readFileSync(
    resolve(root, 'packages/agent-runtime/src/kernel/index.ts'),
    'utf8'
  )
  const executionPolicySource = readFileSync(
    resolve(root, 'packages/agent-runtime/src/tools/ExecutionPolicy.ts'),
    'utf8'
  )

  assert.equal(
    existsSync(kernelPolicyPath),
    false,
    'KernelPermissionPolicy 不得作为未接线的并行权限决策契约保留。'
  )
  assert.doesNotMatch(kernelIndexSource, /permission-policy|KernelPermissionPolicy/u)
  assert.match(executionPolicySource, /class ToolExecutionPolicy/u)
  assert.match(executionPolicySource, /prepareExecution/u)
})

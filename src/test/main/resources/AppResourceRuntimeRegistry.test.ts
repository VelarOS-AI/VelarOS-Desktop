/**
 * @test-meta
 * title: 应用资源运行时注册表
 * summary: 主进程 · 资源插件：额外扫描根与用户停用集的注册表语义。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { appResourceRuntime } from '@velaros/core'

test('appResourceRuntime registers extra roots idempotently and preserves order', () => {
  const before = appResourceRuntime.extraResourceRoots()
  appResourceRuntime.registerExtraResourceRoots(['/velar-test/root-a', ' /velar-test/root-b '])
  appResourceRuntime.registerExtraResourceRoots(['/velar-test/root-a', '', '  '])

  const roots = appResourceRuntime.extraResourceRoots()
  const added = roots.filter((root) => !before.includes(root))
  assert.deepEqual(added, ['/velar-test/root-a', '/velar-test/root-b'])
})

test('appResourceRuntime disabled set is replaced wholesale', () => {
  appResourceRuntime.setDisabledPlugins(['markitdown', 'cloakbrowser'])
  assert.equal(appResourceRuntime.isDisabled('markitdown'), true)
  assert.equal(appResourceRuntime.isDisabled('cloakbrowser'), true)
  assert.equal(appResourceRuntime.isDisabled('codegraph'), false)
  assert.deepEqual(appResourceRuntime.disabledPlugins().toSorted(), [
    'cloakbrowser',
    'markitdown',
  ])

  appResourceRuntime.setDisabledPlugins([])
  assert.equal(appResourceRuntime.isDisabled('markitdown'), false)
  assert.deepEqual(appResourceRuntime.disabledPlugins(), [])
})

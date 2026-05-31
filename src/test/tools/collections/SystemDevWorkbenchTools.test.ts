/**
 * @test-meta
 * title: 系统 Dev Workbench 工具
 * summary: 工具 · 集合工具集合：确认 legacy 自迭代进程工具已从 system-tools 目录移除。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { systemTools } from '@velaros/system-tools'

test('system tool catalog does not expose legacy dev-workbench process tools', () => {
  assert.equal(
    (systemTools as any).inspect_self_iteration_target,
    undefined
  )
  assert.equal(
    (systemTools as any).chat_with_self_iteration_target,
    undefined
  )
})

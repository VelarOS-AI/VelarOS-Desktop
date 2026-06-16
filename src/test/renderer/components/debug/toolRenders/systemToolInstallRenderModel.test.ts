/**
 * @test-meta
 * title: 系统工具安装渲染模型
 * summary: 渲染层 · 工具渲染：验证安装申请紧凑摘要不会重复同一命令。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { buildSystemToolInstallCompactLine } from '@/components/debug/toolRenders/systemToolInstall/systemToolInstallRenderModel'

test('system tool install compact line removes duplicated command parts', () => {
  assert.equal(
    buildSystemToolInstallCompactLine([
      'xyzzz-nonexistent-cmd-v3',
      'xyzzz-nonexistent-cmd-v3',
      '当前还没有 xyzzz-nonexistent-cmd-v3 的自动安装建议定义；请向用户确认替代方案。',
    ]),
    'xyzzz-nonexistent-cmd-v3 · 当前还没有 xyzzz-nonexistent-cmd-v3 的自动安装建议定义；请向用户确认替代方案。'
  )
})

test('system tool install compact line preserves distinct label and command parts', () => {
  assert.equal(
    buildSystemToolInstallCompactLine(['Pipe Viewer (pv)', 'pv', 'pv 已安装并可用。']),
    'Pipe Viewer (pv) · pv · pv 已安装并可用。'
  )
})

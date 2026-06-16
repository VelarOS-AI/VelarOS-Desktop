/**
 * @test-meta
 * title: 工具调用折叠生命周期
 * summary: 渲染层 · 工具函数：验证工具调用发起时自动展开，全部结束后自动折叠。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveToolActivityDisclosureLifecycle } from '../../../renderer/src/utils/tool/toolActivityDisclosure.utils'

test('tool activity disclosure expands and requests content while a tool is running', () => {
  assert.deepEqual(
    resolveToolActivityDisclosureLifecycle({
      currentExpanded: false,
      currentContentRequested: false,
      wasRunning: false,
      hasRunningTool: true,
    }),
    {
      expanded: true,
      contentRequested: true,
    }
  )
})

test('tool activity disclosure collapses when the running tools all finish', () => {
  assert.deepEqual(
    resolveToolActivityDisclosureLifecycle({
      currentExpanded: true,
      currentContentRequested: true,
      wasRunning: true,
      hasRunningTool: false,
    }),
    {
      expanded: false,
      contentRequested: true,
    }
  )
})

test('tool activity disclosure preserves manual state when no running transition happened', () => {
  assert.deepEqual(
    resolveToolActivityDisclosureLifecycle({
      currentExpanded: true,
      currentContentRequested: true,
      wasRunning: false,
      hasRunningTool: false,
    }),
    {
      expanded: true,
      contentRequested: true,
    }
  )
})

/**
 * @test-meta
 * title: 工具调用折叠生命周期
 * summary: 渲染层 · 工具函数：验证工具调用发起时自动展开，运行结束不自动折叠，历史恢复保持初始折叠。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { resolveToolActivityDisclosureLifecycle } from '../../../renderer/src/utils/tool/toolActivityDisclosure.utils'

const TestDir = dirname(fileURLToPath(import.meta.url))
const AssistantMessageSegmentsSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/bubbles/AssistantMessageSegments.tsx'
)
const MessageToolActivitySourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/tools/MessageToolActivity.tsx'
)

test('tool activity disclosure expands and requests content while a tool is running', () => {
  assert.deepEqual(
    resolveToolActivityDisclosureLifecycle({
      currentExpanded: false,
      currentContentRequested: false,
      wasRunning: false,
      userInteracted: false,
      hasRunningTool: true,
      hasFollowingContent: false,
    }),
    {
      expanded: true,
      contentRequested: true,
    }
  )
})

test('tool activity disclosure does not override a manual collapse while a tool is still running', () => {
  assert.deepEqual(
    resolveToolActivityDisclosureLifecycle({
      currentExpanded: false,
      currentContentRequested: true,
      wasRunning: true,
      userInteracted: true,
      hasRunningTool: true,
      hasFollowingContent: true,
    }),
    {
      expanded: false,
      contentRequested: true,
    }
  )
})

test('tool activity disclosure stays expanded when running tools finish before following content appears', () => {
  assert.deepEqual(
    resolveToolActivityDisclosureLifecycle({
      currentExpanded: true,
      currentContentRequested: true,
      wasRunning: true,
      userInteracted: false,
      hasRunningTool: false,
      hasFollowingContent: false,
    }),
    {
      expanded: true,
      contentRequested: true,
    }
  )
})

test('tool activity disclosure stays expanded after running tools finish and following content appears', () => {
  assert.deepEqual(
    resolveToolActivityDisclosureLifecycle({
      currentExpanded: true,
      currentContentRequested: true,
      wasRunning: true,
      userInteracted: false,
      hasRunningTool: false,
      hasFollowingContent: true,
    }),
    {
      expanded: true,
      contentRequested: true,
    }
  )
})

test('restored completed tool activity stays collapsed on initial entry', () => {
  assert.deepEqual(
    resolveToolActivityDisclosureLifecycle({
      currentExpanded: false,
      currentContentRequested: false,
      wasRunning: false,
      userInteracted: false,
      hasRunningTool: false,
      hasFollowingContent: false,
    }),
    {
      expanded: false,
      contentRequested: false,
    }
  )
})

test('tool activity disclosure preserves manual state when no running transition happened', () => {
  assert.deepEqual(
    resolveToolActivityDisclosureLifecycle({
      currentExpanded: true,
      currentContentRequested: true,
      wasRunning: false,
      userInteracted: true,
      hasRunningTool: false,
      hasFollowingContent: true,
    }),
    {
      expanded: true,
      contentRequested: true,
    }
  )
})

test('assistant activity disclosure does not wire following content into delayed auto-collapse', () => {
  const segmentsSource = readFileSync(AssistantMessageSegmentsSourcePath, 'utf8')
  const activitySource = readFileSync(MessageToolActivitySourcePath, 'utf8')

  assert.match(activitySource, /\bhasFollowingContent\b/u)
  assert.doesNotMatch(segmentsSource, /hasFollowingContent=\{hasFollowingActivityContent\}/u)
})

/**
 * @test-meta
 * title: 工具前缀图标
 * summary: 渲染层 · 工具函数：验证工具前缀图标按工具语义映射，而不是退回通用列表或扳手图标。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import {
  ArchiveIcon,
  HourglassIcon,
  RobotIcon,
  SealQuestionIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  TargetIcon,
  TrayArrowUpIcon,
} from '@phosphor-icons/react'
import { test } from 'bun:test'

import { toolLeadingPhosphorIconForTool } from '../../../renderer/src/utils/tool/toolLeadingPhosphorIcon'

function iconTypeForTool(toolName: string): unknown {
  return toolLeadingPhosphorIconForTool(toolName).type
}

test('toolLeadingPhosphorIconForTool maps control-plane tools to semantic icons', () => {
  assert.equal(iconTypeForTool('create_goal'), TargetIcon)
  assert.equal(iconTypeForTool('switch_run_profile'), SlidersHorizontalIcon)
  assert.equal(iconTypeForTool('list_active_directives'), ShieldCheckIcon)
  assert.equal(iconTypeForTool('archive_active_directive'), ArchiveIcon)
  assert.equal(iconTypeForTool('archive_memory'), ArchiveIcon)
  assert.equal(iconTypeForTool('request_confirmation'), SealQuestionIcon)
  assert.equal(iconTypeForTool('wait_for_observation'), HourglassIcon)
  assert.equal(iconTypeForTool('dispatch_agent'), RobotIcon)
})

test('toolLeadingPhosphorIconForTool keeps tool-space page loading distinct from the map', () => {
  assert.equal(iconTypeForTool('tool_replace'), TrayArrowUpIcon)
})

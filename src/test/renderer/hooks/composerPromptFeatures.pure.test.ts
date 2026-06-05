/**
 * @test-meta
 * title: 聊天输入插件激活项
 * summary: 渲染层 · 钩子纯函数：验证 Office 子插件激活后外层 chip 显示具体插件。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { buildActivePluginOptions } from '../../../renderer/src/hooks/chat/composer/useComposerPromptFeatures.pure'
import type { ChatPromptFeatureId } from '../../../shared/types'

function activePluginIds(features: ChatPromptFeatureId[]): string[] {
  return buildActivePluginOptions(new Set(features)).map((option) => option.id)
}

test('single Office child feature appears as its own active plugin chip', () => {
  assert.deepEqual(activePluginIds(['office-document']), ['office-document'])
})

test('full Office feature still appears as the Office active plugin chip', () => {
  assert.deepEqual(activePluginIds(['office']), ['office'])
})

test('Office PDF child features collapse to the PDF active plugin chip', () => {
  assert.deepEqual(activePluginIds(['office-pdf-convert']), ['office-pdf'])
})

test('active plugin chips keep prompt feature order across Office children and other plugins', () => {
  assert.deepEqual(activePluginIds(['widget', 'office-spreadsheet', 'browser']), [
    'office-spreadsheet',
    'browser',
  ])
})

test('workspace sandbox experiment appears as an active plugin chip when selected', () => {
  assert.deepEqual(activePluginIds(['workspace-sandbox']), ['workspace-sandbox'])
})

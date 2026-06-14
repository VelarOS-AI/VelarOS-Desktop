/**
 * @test-meta
 * title: 聊天输入插件激活项
 * summary: 渲染层 · 钩子纯函数：验证 Office 子插件激活后外层 chip 显示具体插件。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatPromptFeatureId } from '@velaros/core/types'

import {
  applyPromptFeatureGroupSelection,
  buildActivePluginOptions,
  buildAvailablePluginOptions,
} from '../../../renderer/src/hooks/chat/composer/useComposerPromptFeatures.pure'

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

test('workspace sandbox is not modeled as an active plugin chip', () => {
  assert.deepEqual(activePluginIds(['workspace-sandbox' as ChatPromptFeatureId]), [])
})

test('available plugin options include Office parent and child plugin groups', () => {
  const optionIds = buildAvailablePluginOptions().map((option) => option.id)

  assert.equal(optionIds.includes('office'), true)
  assert.equal(optionIds.includes('office-pdf'), true)
  assert.equal(optionIds.includes('browser'), true)
})

test('selecting full Office plugin clears Office child selections', () => {
  const officeOption = buildAvailablePluginOptions().find((option) => option.id === 'office')

  assert.ok(officeOption)
  assert.deepEqual(
    applyPromptFeatureGroupSelection({
      promptFeatures: ['office-document', 'office-pdf-convert'],
      option: officeOption,
      enabled: true,
    }),
    ['office']
  )
})

test('locked plugin feature remains selected when disabling a plugin group', () => {
  const pdfOption = buildAvailablePluginOptions().find((option) => option.id === 'office-pdf')

  assert.ok(pdfOption)
  assert.deepEqual(
    applyPromptFeatureGroupSelection({
      promptFeatures: ['office-pdf-convert', 'office-pdf-edit'],
      lockedPromptFeatures: ['office-pdf-edit'],
      option: pdfOption,
      enabled: false,
    }),
    ['office-pdf-edit']
  )
})

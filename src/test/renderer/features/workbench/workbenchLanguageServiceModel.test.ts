/**
 * @test-meta
 * title: 语言服务模型
 * summary: 渲染层 · 功能：验证语言服务模型的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  getPluginWorkbenchLanguageServices,
  resolveBuiltinWorkbenchLanguageService,
  resolvePluginWorkbenchLanguageService,
} from '../../../../renderer/src/features/workbench/models/editor/workbenchLanguageServiceModel'

test('workbench language service model treats frontend stack and Python as builtins', () => {
  assert.equal(
    resolveBuiltinWorkbenchLanguageService('tsx')?.runtime,
    'typescript-language-service'
  )
  assert.equal(
    resolveBuiltinWorkbenchLanguageService('jsx')?.runtime,
    'typescript-language-service'
  )
  assert.equal(resolveBuiltinWorkbenchLanguageService('html')?.runtime, 'html-language-service')
  assert.equal(resolveBuiltinWorkbenchLanguageService('scss')?.runtime, 'css-language-service')
  assert.equal(resolveBuiltinWorkbenchLanguageService('py')?.runtime, 'python-language-server')
})

test('workbench language service model keeps other language servers plugin-installed', () => {
  assert.equal(resolvePluginWorkbenchLanguageService('java')?.installKind, 'plugin')
  assert.equal(resolvePluginWorkbenchLanguageService('cpp')?.command, 'clangd')
  assert.equal(resolvePluginWorkbenchLanguageService('go')?.command, 'gopls')
  assert.equal(resolvePluginWorkbenchLanguageService('rs')?.command, 'rust-analyzer')
  assert.equal(
    getPluginWorkbenchLanguageServices().some((service) => service.id === 'python'),
    false
  )
})

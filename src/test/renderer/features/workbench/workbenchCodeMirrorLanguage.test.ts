/**
 * @test-meta
 * title: 代码语言
 * summary: 渲染层 · 功能：验证代码语言的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveWorkbenchCodeMirrorLanguage } from '../../../../renderer/src/features/workbench/models/editor/workbenchCodeMirrorLanguage'

test('workbench CodeMirror language provides TypeScript and JSX as builtin support', () => {
  const support = resolveWorkbenchCodeMirrorLanguage('src/example.ts', 'TypeScript')
  const tsxSupport = resolveWorkbenchCodeMirrorLanguage('src/App.tsx', 'TypeScript React')
  const jsxSupport = resolveWorkbenchCodeMirrorLanguage('src/App.jsx', 'JavaScript React')

  assert.equal(support.mode, 'builtin')
  assert.equal(support.plugin, null)
  assert.equal(Array.isArray(support.extension), false)
  assert.equal(tsxSupport.mode, 'builtin')
  assert.equal(jsxSupport.mode, 'builtin')
})

test('workbench CodeMirror language provides web and Python as builtin support', () => {
  const cssSupport = resolveWorkbenchCodeMirrorLanguage('src/styles/app.css', 'CSS')
  const htmlSupport = resolveWorkbenchCodeMirrorLanguage('src/index.html', 'HTML')
  const pythonSupport = resolveWorkbenchCodeMirrorLanguage('scripts/check.py', 'Python')

  assert.equal(cssSupport.mode, 'builtin')
  assert.equal(cssSupport.plugin, null)
  assert.equal(Array.isArray(cssSupport.extension), false)
  assert.equal(htmlSupport.mode, 'builtin')
  assert.equal(htmlSupport.plugin, null)
  assert.equal(Array.isArray(htmlSupport.extension), false)
  assert.equal(pythonSupport.mode, 'builtin')
})

test('workbench CodeMirror language enables secondary language plugins after download', () => {
  assert.equal(
    resolveWorkbenchCodeMirrorLanguage('src/Main.java', 'Java', new Set(['java'])).mode,
    'plugin-installed'
  )
  assert.equal(
    resolveWorkbenchCodeMirrorLanguage('src/native.cpp', 'C++', new Set(['cpp'])).mode,
    'plugin-installed'
  )
  assert.equal(
    resolveWorkbenchCodeMirrorLanguage('cmd/server.go', 'Go', new Set(['go'])).mode,
    'plugin-installed'
  )
  assert.equal(
    resolveWorkbenchCodeMirrorLanguage('src/lib.rs', 'Rust', new Set(['rust'])).mode,
    'plugin-installed'
  )
})

test('workbench CodeMirror language still gates non-builtin languages behind plugins', () => {
  const support = resolveWorkbenchCodeMirrorLanguage('src/Main.java', 'Java')

  assert.equal(support.mode, 'plugin-required')
  assert.equal(support.plugin?.id, 'java')
  assert.deepEqual(support.extension, [])
})

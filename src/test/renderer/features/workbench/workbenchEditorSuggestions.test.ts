/**
 * @test-meta
 * title: 编辑器建议
 * summary: 渲染层 · 功能：验证编辑器建议的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  applyWorkbenchEditorSuggestion,
  buildLocalWorkbenchEditorSuggestions,
  buildWorkbenchEditorSuggestionRequest,
  shouldAutoOpenWorkbenchEditorSuggestions,
} from '../../../../renderer/src/features/workbench/models/editor/workbenchEditorSuggestions'

test('workbench editor suggestions build a bounded request around the cursor', () => {
  const content = `${'x'.repeat(3000)}\nconst userName = user`
  const selectionStart = content.length
  const request = buildWorkbenchEditorSuggestionRequest({
    path: 'src/example.ts',
    language: 'TypeScript',
    content,
    selectionStart,
    selectionEnd: selectionStart,
  })

  assert.equal(request.path, 'src/example.ts')
  assert.equal(request.language, 'TypeScript')
  assert.equal(request.prefix, 'user')
  assert.equal(request.currentLine, 'const userName = user')
  assert.equal(request.beforeCursor.length, 2400)
  assert.equal(request.afterCursor, '')
})

test('workbench editor suggestions prefer matching current-file symbols', () => {
  const content = 'const userName = "Ada"\nconst userRole = "admin"\nuser'
  const request = buildWorkbenchEditorSuggestionRequest({
    path: 'src/example.ts',
    language: 'TypeScript',
    content,
    selectionStart: content.length,
    selectionEnd: content.length,
  })
  const suggestions = buildLocalWorkbenchEditorSuggestions(request)

  assert.deepEqual(
    suggestions.slice(0, 2).map((suggestion) => [suggestion.label, suggestion.kind]),
    [
      ['userName', 'symbol'],
      ['userRole', 'symbol'],
    ]
  )
})

test('workbench editor suggestions apply a selected completion over the prefix', () => {
  const content = 'const userName = "Ada"\nuser'
  const request = buildWorkbenchEditorSuggestionRequest({
    path: 'src/example.ts',
    language: 'TypeScript',
    content,
    selectionStart: content.length,
    selectionEnd: content.length,
  })
  const suggestion = buildLocalWorkbenchEditorSuggestions(request)[0]

  assert.ok(suggestion)
  const expectedContent = 'const userName = "Ada"\nuserName'
  assert.deepEqual(applyWorkbenchEditorSuggestion(content, suggestion), {
    content: expectedContent,
    selectionStart: expectedContent.length,
    selectionEnd: expectedContent.length,
  })
})

test('workbench editor suggestions include language keyword fallbacks', () => {
  const content = 'ret'
  const request = buildWorkbenchEditorSuggestionRequest({
    path: 'src/example.ts',
    language: 'TypeScript',
    content,
    selectionStart: content.length,
    selectionEnd: content.length,
  })

  assert.equal(buildLocalWorkbenchEditorSuggestions(request)[0]?.label, 'return')
})

test('workbench editor suggestions include project symbols outside the current file', () => {
  const content = 'pro'
  const request = buildWorkbenchEditorSuggestionRequest({
    path: 'src/current.ts',
    language: 'TypeScript',
    content,
    selectionStart: content.length,
    selectionEnd: content.length,
  })
  const suggestions = buildLocalWorkbenchEditorSuggestions(request, {
    projectContext: {
      loadedDirectoryCount: 1,
      indexedFileCount: 1,
      files: [],
      symbols: [
        {
          label: 'projectContextIndex',
          path: 'src/context.ts',
          language: 'TypeScript',
          count: 3,
        },
      ],
    },
  })

  assert.deepEqual(
    suggestions.map((suggestion) => [
      suggestion.label,
      suggestion.insertText,
      suggestion.kind,
      suggestion.detail,
    ]),
    [['projectContextIndex', 'projectContextIndex', 'project-symbol', 'src/context.ts']]
  )
})

test('workbench editor suggestions include loaded project file paths', () => {
  const content = 'Work'
  const request = buildWorkbenchEditorSuggestionRequest({
    path: 'src/current.ts',
    language: 'TypeScript',
    content,
    selectionStart: content.length,
    selectionEnd: content.length,
  })
  const suggestions = buildLocalWorkbenchEditorSuggestions(request, {
    projectContext: {
      loadedDirectoryCount: 1,
      indexedFileCount: 0,
      symbols: [],
      files: [
        {
          path: 'src/features/workbench/components/editor/EditorPanel.tsx',
          name: 'EditorPanel.tsx',
          language: 'TypeScript',
        },
      ],
    },
  })

  assert.deepEqual(
    suggestions.map((suggestion) => [
      suggestion.label,
      suggestion.insertText,
      suggestion.kind,
      suggestion.detail,
    ]),
    [
      [
        'EditorPanel.tsx',
        'src/features/workbench/components/editor/EditorPanel.tsx',
        'file',
        'src/features/workbench/components/editor/EditorPanel.tsx',
      ],
    ]
  )
})

test('workbench editor suggestions auto-open only for useful typing contexts', () => {
  const content = 'const projectContextIndex = {}\npr'
  const request = buildWorkbenchEditorSuggestionRequest({
    path: 'src/example.ts',
    language: 'TypeScript',
    content,
    selectionStart: content.length,
    selectionEnd: content.length,
  })
  const suggestions = buildLocalWorkbenchEditorSuggestions(request)

  assert.equal(shouldAutoOpenWorkbenchEditorSuggestions(request, suggestions), true)

  const shortContent = 'p'
  const shortRequest = buildWorkbenchEditorSuggestionRequest({
    path: 'src/example.ts',
    language: 'TypeScript',
    content: shortContent,
    selectionStart: shortContent.length,
    selectionEnd: shortContent.length,
  })

  assert.equal(shouldAutoOpenWorkbenchEditorSuggestions(shortRequest, suggestions), false)
})

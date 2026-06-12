/**
 * @test-meta
 * title: CodeMirror 语言服务补全
 * summary: 渲染层 · 功能：验证语言服务补全映射与 openFiles 请求构建。
 * area: renderer
 */
import '@shared/extensions'

import assert from 'node:assert/strict'

import { EditorState } from '@codemirror/state'
import { test } from 'bun:test'

import {
  applyWorkbenchLanguageServiceEditsToContent,
  buildWorkbenchLanguageServiceOpenFiles,
  buildWorkbenchLanguageServiceRequestBase,
  diagnosticToCodeMirrorLintRange,
  mapWorkbenchLanguageServiceCompletionToCodeMirror,
  mergeWorkbenchLanguageServiceCompletions,
  usesWorkbenchTypeScriptLanguageService,
} from '../../../../renderer/src/features/workbench/models/editor/workbenchCodeMirrorLanguageService'

test('usesWorkbenchTypeScriptLanguageService detects TypeScript files', () => {
  assert.equal(usesWorkbenchTypeScriptLanguageService('src/app.ts'), true)
  assert.equal(usesWorkbenchTypeScriptLanguageService('src/app.tsx'), true)
  assert.equal(usesWorkbenchTypeScriptLanguageService('styles/app.css'), false)
})

test('buildWorkbenchLanguageServiceOpenFiles only includes dirty open tabs', () => {
  assert.deepEqual(
    buildWorkbenchLanguageServiceOpenFiles([
      {
        path: 'src/a.ts',
        content: 'const a = 1',
        file: {
          projectRoot: '/project',
          path: 'src/a.ts',
          content: 'const a = 0',
          size: 10,
          modifiedAt: 1,
          totalLines: 1,
          truncated: false,
        },
      },
      {
        path: 'src/b.ts',
        content: 'const b = 1',
        file: {
          projectRoot: '/project',
          path: 'src/b.ts',
          content: 'const b = 1',
          size: 10,
          modifiedAt: 1,
          totalLines: 1,
          truncated: false,
        },
      },
    ]),
    [{ path: 'src/a.ts', content: 'const a = 1' }]
  )
})

test('mapWorkbenchLanguageServiceCompletionToCodeMirror preserves sortText and documentation', () => {
  const completion = mapWorkbenchLanguageServiceCompletionToCodeMirror({
    path: 'src/app.ts',
    item: {
      label: 'useState',
      kind: 'function',
      detail: 'react',
      documentation: '() => void',
      insertText: 'useState($1)',
      sortText: '0',
      isSnippet: true,
    },
  })

  assert.equal(completion.label, 'useState')
  assert.equal(completion.sortText, '0')
  assert.equal(completion.detail, 'react')
  assert.equal(completion.info, '() => void')
  assert.equal(typeof completion.apply, 'function')
})

test('mergeWorkbenchLanguageServiceCompletions prefers language service items first', () => {
  const merged = mergeWorkbenchLanguageServiceCompletions({
    path: 'src/app.ts',
    localOptions: [{ label: 'localSymbol', apply: 'localSymbol', boost: -2 }],
    items: [{ label: 'languageServiceSymbol', insertText: 'languageServiceSymbol', kind: 'function' }],
    from: 0,
    to: 0,
  })

  assert.deepEqual(merged.map((item) => item.label), ['languageServiceSymbol', 'localSymbol'])
})

test('diagnosticToCodeMirrorLintRange converts 1-based line columns to document offsets', () => {
  const state = EditorState.create({ doc: 'const value = 1\nconst next = 2\n' })
  const range = diagnosticToCodeMirrorLintRange(state, {
    path: 'src/app.ts',
    severity: 'error',
    message: 'Type mismatch',
    range: {
      startLine: 2,
      startColumn: 7,
      endLine: 2,
      endColumn: 11,
    },
  })

  assert.deepEqual(range, {
    from: 22,
    to: 26,
    severity: 'error',
    message: 'Type mismatch',
  })
})

test('buildWorkbenchLanguageServiceRequestBase includes open files in IPC payload', () => {
  assert.deepEqual(
    buildWorkbenchLanguageServiceRequestBase({
      projectRoot: '/project',
      path: 'src/app.ts',
      language: 'TypeScript',
      content: 'const app = 1',
      openTabs: [
        {
          path: 'src/other.ts',
          content: 'export const other = 2',
          file: {
            projectRoot: '/project',
            path: 'src/other.ts',
            content: 'export const other = 1',
            size: 10,
            modifiedAt: 1,
            totalLines: 1,
            truncated: false,
          },
        },
      ],
    }),
    {
      projectRoot: '/project',
      path: 'src/app.ts',
      language: 'TypeScript',
      content: 'const app = 1',
      openFiles: [{ path: 'src/other.ts', content: 'export const other = 2' }],
    }
  )
})

test('applyWorkbenchLanguageServiceEditsToContent applies multi-line edits in reverse order', () => {
  const content = 'const alpha = 1\nconst beta = 2\n'
  const nextContent = applyWorkbenchLanguageServiceEditsToContent(content, [
    {
      range: { startLine: 1, startColumn: 7, endLine: 1, endColumn: 12 },
      newText: 'renamedAlpha',
    },
    {
      range: { startLine: 2, startColumn: 7, endLine: 2, endColumn: 11 },
      newText: 'renamedBeta',
    },
  ])

  assert.equal(nextContent, 'const renamedAlpha = 1\nconst renamedBeta = 2\n')
})

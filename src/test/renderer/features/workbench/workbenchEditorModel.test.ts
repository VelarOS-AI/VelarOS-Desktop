/**
 * @test-meta
 * title: 编辑器模型
 * summary: 渲染层 · 功能：验证编辑器模型的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  applyWorkbenchEditorTabEdit,
  buildWorkbenchEditorFindMatches,
  buildWorkbenchEditorFoldRanges,
  buildWorkbenchEditorLineNumbers,
  buildWorkbenchEditorLineNumberText,
  buildWorkbenchEditorOutline,
  buildWorkbenchEditorProblems,
  buildWorkbenchFoldedEditorDocument,
  getWorkbenchEditorCursorPosition,
  getWorkbenchEditorLineCount,
  getWorkbenchEditorLineStartOffset,
  parseWorkbenchGoToLineInput,
} from '../../../../renderer/src/features/workbench/models/editor/workbenchEditorModel'

test('workbench editor model reports line count, line numbers, and cursor position', () => {
  const content = 'one\ntwo\nthree'

  assert.equal(getWorkbenchEditorLineCount(''), 1)
  assert.equal(getWorkbenchEditorLineCount(content), 3)
  assert.equal(buildWorkbenchEditorLineNumberText(3), '1\n2\n3')
  assert.deepEqual(buildWorkbenchEditorLineNumbers(3), [1, 2, 3])
  assert.deepEqual(getWorkbenchEditorCursorPosition(content, 4), { line: 2, column: 1 })
  assert.deepEqual(getWorkbenchEditorCursorPosition(content, 99), { line: 3, column: 6 })
  assert.equal(getWorkbenchEditorLineStartOffset(content, 2), 4)
  assert.equal(getWorkbenchEditorLineStartOffset(content, 99), content.length)
})

test('workbench editor model folds brace ranges into a safe read-only view', () => {
  const content = ['export default {', '  build: {', '    sourcemap: true,', '  },', '}'].join('\n')
  const ranges = buildWorkbenchEditorFoldRanges(content)
  const outerRange = ranges.find((range) => range.startLine === 1)

  assert.ok(outerRange)
  assert.equal(outerRange.endLine, 5)
  assert.deepEqual(buildWorkbenchFoldedEditorDocument(content, ranges, new Set([outerRange.id])), {
    content: 'export default { /* ... 4 lines folded ... */',
    lineNumbers: [1],
  })
})

test('workbench editor model inserts indentation at the cursor', () => {
  assert.deepEqual(applyWorkbenchEditorTabEdit('const value = 1', 6, 6), {
    content: 'const   value = 1',
    selectionStart: 8,
    selectionEnd: 8,
  })
})

test('workbench editor model indents and unindents selected lines', () => {
  const indented = applyWorkbenchEditorTabEdit('a\nb\nc', 0, 3)

  assert.deepEqual(indented, {
    content: '  a\n  b\nc',
    selectionStart: 2,
    selectionEnd: 7,
  })

  assert.deepEqual(
    applyWorkbenchEditorTabEdit(indented.content, indented.selectionStart, indented.selectionEnd, {
      unindent: true,
    }),
    {
      content: 'a\nb\nc',
      selectionStart: 0,
      selectionEnd: 3,
    }
  )
})

test('workbench editor model builds code and markdown outlines', () => {
  const codeOutline = buildWorkbenchEditorOutline(
    [
      'export interface WorkbenchProject {',
      '  id: string',
      '}',
      'export function useWorkbenchController() {',
      '  return null',
      '}',
      'const localState = {}',
    ].join('\n'),
    'src/workbench.ts'
  )

  assert.deepEqual(
    codeOutline.map((item) => [item.kind, item.label, item.line]),
    [
      ['interface', 'WorkbenchProject', 1],
      ['function', 'useWorkbenchController', 4],
      ['constant', 'localState', 7],
    ]
  )

  assert.deepEqual(
    buildWorkbenchEditorOutline('# Title\n\n## Section', 'README.md').map((item) => [
      item.kind,
      item.label,
      item.line,
    ]),
    [
      ['heading', 'Title', 1],
      ['heading', 'Section', 3],
    ]
  )
})

test('workbench editor model finds literal matches case-insensitively', () => {
  const matches = buildWorkbenchEditorFindMatches('Alpha beta\nalpha BETA\nalphabet', 'alpha')

  assert.deepEqual(
    matches.map((match) => [match.start, match.end, match.line, match.column]),
    [
      [0, 5, 1, 1],
      [11, 16, 2, 1],
      [22, 27, 3, 1],
    ]
  )
  assert.equal(buildWorkbenchEditorFindMatches('abc', '').length, 0)
})

test('workbench editor model parses go-to-line targets', () => {
  assert.deepEqual(parseWorkbenchGoToLineInput('12', 80), { line: 12, column: 1 })
  assert.deepEqual(parseWorkbenchGoToLineInput('12:4', 80), { line: 12, column: 4 })
  assert.deepEqual(parseWorkbenchGoToLineInput('12, 4', 80), { line: 12, column: 4 })
  assert.deepEqual(parseWorkbenchGoToLineInput('120:3', 80), { line: 80, column: 3 })
  assert.equal(parseWorkbenchGoToLineInput('abc', 80), null)
  assert.equal(parseWorkbenchGoToLineInput('0', 80), null)
  assert.equal(parseWorkbenchGoToLineInput('1:0', 80), null)
})

test('workbench editor model reports lightweight problems', () => {
  const problems = buildWorkbenchEditorProblems(
    ['// TODO: clean this up', 'console.log(value)', 'debugger', 'const value = 1  '].join('\n')
  )

  assert.deepEqual(
    problems.map((problem) => [problem.kind, problem.severity, problem.line]),
    [
      ['todo', 'hint', 1],
      ['console', 'warning', 2],
      ['debugger', 'warning', 3],
      ['trailing-whitespace', 'hint', 4],
    ]
  )
})

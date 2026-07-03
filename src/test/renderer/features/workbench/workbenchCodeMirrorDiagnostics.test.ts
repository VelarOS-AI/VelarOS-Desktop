/**
 * @test-meta
 * title: CodeMirror 诊断可视化
 * summary: 渲染层 · 功能：验证未使用变量、拼写检查与诊断映射。
 * area: renderer
 */
import '@shared/extensions'

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

import { EditorState } from '@codemirror/state'
import { test } from 'bun:test'

import {
  buildWorkbenchDiagnosticForegroundDecorations,
  buildWorkbenchIdentifierSpellDiagnostics,
  isWorkbenchUnresolvedNameDiagnostic,
  isWorkbenchUnresolvedNameDiagnosticCode,
  isWorkbenchUnusedVariableDiagnosticCode,
  mapWorkbenchDiagnosticToCodeMirror,
  WORKBENCH_TS_UNRESOLVED_NAME_DIAGNOSTIC_CODES,
  WORKBENCH_TS_UNUSED_DIAGNOSTIC_CODES,
} from '../../../../renderer/src/features/workbench/models/editor/workbenchCodeMirrorDiagnostics'
import {
  isRecognizedEnglishSegment,
  isWorkbenchEnglishWord,
} from '../../../../renderer/src/features/workbench/models/editor/workbenchEnglishWordSet'

test('isWorkbenchUnusedVariableDiagnosticCode recognizes TS unused codes', () => {
  for (const code of WORKBENCH_TS_UNUSED_DIAGNOSTIC_CODES) {
    assert.equal(isWorkbenchUnusedVariableDiagnosticCode(code), true)
  }

  assert.equal(isWorkbenchUnusedVariableDiagnosticCode(2304), false)
})

test('isWorkbenchUnresolvedNameDiagnosticCode recognizes TS unresolved name codes', () => {
  for (const code of WORKBENCH_TS_UNRESOLVED_NAME_DIAGNOSTIC_CODES) {
    assert.equal(isWorkbenchUnresolvedNameDiagnosticCode(code), true)
  }

  assert.equal(isWorkbenchUnresolvedNameDiagnosticCode(6133), false)
})

test('mapWorkbenchDiagnosticToCodeMirror grays out unused locals', () => {
  const state = EditorState.create({ doc: 'const now = new Date()\n' })
  const diagnostic = mapWorkbenchDiagnosticToCodeMirror(state, {
    path: 'src/app.ts',
    severity: 'warning',
    code: 6133,
    message: "'now' is declared but its value is never read.",
    source: 'typescript',
    range: {
      startLine: 1,
      startColumn: 7,
      endLine: 1,
      endColumn: 10,
    },
  })

  assert.equal(diagnostic?.severity, 'info')
  assert.equal(diagnostic?.markClass, ' cm-workbenchUnusedVariable')
})

test('mapWorkbenchDiagnosticToCodeMirror paints unresolved names red', () => {
  const state = EditorState.create({ doc: 'console.log(lst)\n' })
  const diagnostic = mapWorkbenchDiagnosticToCodeMirror(state, {
    path: 'src/app.ts',
    severity: 'error',
    code: 2304,
    message: "Cannot find name 'lst'.",
    source: 'typescript',
    range: {
      startLine: 1,
      startColumn: 13,
      endLine: 1,
      endColumn: 16,
    },
  })

  assert.equal(diagnostic?.severity, 'error')
  assert.equal(diagnostic?.markClass, ' cm-workbenchErrorIdentifier')
})

test('buildWorkbenchDiagnosticForegroundDecorations marks unresolved and unused ranges', () => {
  const decorations = buildWorkbenchDiagnosticForegroundDecorations([
    {
      from: 12,
      to: 18,
      severity: 'error',
      markClass: ' cm-workbenchErrorIdentifier',
      message: "Cannot find name 'respone'.",
    },
    {
      from: 0,
      to: 8,
      severity: 'info',
      markClass: ' cm-workbenchUnusedVariable',
      message: "'response' is declared but its value is never read.",
    },
    {
      from: 20,
      to: 24,
      severity: 'warning',
      message: 'Generic warning without foreground mark.',
    },
  ])

  let errorClass = ''
  let unusedClass = ''
  let genericCount = 0

  decorations.between(0, 100, (_from, _to, { spec }) => {
    const className = typeof spec.class === 'string' ? spec.class : ''
    if (className.includes('cm-workbenchErrorIdentifier')) errorClass = className
    if (className.includes('cm-workbenchUnusedVariable')) unusedClass = className
    if (!className) genericCount += 1
  })

  assert.equal(errorClass, 'cm-workbenchErrorIdentifier')
  assert.equal(unusedClass, 'cm-workbenchUnusedVariable')
  assert.equal(genericCount, 0)
})

test('isWorkbenchUnresolvedNameDiagnostic matches message fallback without code', () => {
  assert.equal(
    isWorkbenchUnresolvedNameDiagnostic({
      severity: 'error',
      source: 'typescript',
      message: "Cannot find name 'readFile'.",
    }),
    true
  )
  assert.equal(
    isWorkbenchUnresolvedNameDiagnostic({
      severity: 'error',
      source: 'typescript',
      message: "Property 'foo' does not exist on type 'Bar'.",
    }),
    false
  )
})

test('buildWorkbenchIdentifierSpellDiagnostics flags unknown camelCase segments', () => {
  const content = 'function buildAgigReport() {\n  return 1\n}\n'
  const diagnostics = buildWorkbenchIdentifierSpellDiagnostics(content, 'src/app.ts')

  assert.equal(
    diagnostics.some(
      (diagnostic) =>
        diagnostic.source === 'spellcheck' &&
        diagnostic.message.includes('Agig') &&
        diagnostic.range.startColumn === 15 &&
        diagnostic.range.endColumn === 19
    ),
    true
  )
})

test('buildWorkbenchIdentifierSpellDiagnostics skips dictionary-backed camelCase segments', () => {
  const content = [
    'const clone = structuredClone(value)',
    'createSeedWorkspace()',
    'interface Stats { oldestDays: number; averageDays: number }',
    'const priority = 1',
    'const items = []',
    'const updatedAt = 0',
    'const projectId = 1',
    'const workItems = []',
    'const getTime = Date.now',
    'const diff = updatedAt',
    'class AgingBucket {}',
    'Math.floor(value)',
  ].join('\n')
  const diagnostics = buildWorkbenchIdentifierSpellDiagnostics(content, 'src/app.ts')

  assert.equal(diagnostics.length, 0)
})

test('workbench English dictionary stays in raw asset instead of TypeScript literals', () => {
  const modulePath =
    'src/renderer/src/features/workbench/models/editor/workbenchEnglishWordSet.ts'
  const assetPath =
    'src/renderer/src/features/workbench/models/editor/workbenchEnglishWords.txt'
  const moduleSource = readFileSync(modulePath, 'utf8')

  assert.equal(existsSync(assetPath), true)
  assert.match(moduleSource, /workbenchEnglishWords\.txt\?raw/u)
  assert.doesNotMatch(moduleSource, /new Set<string>\(\[\s*'/u)
  assert.ok(moduleSource.split('\n').length < 80)
  assert.equal(isWorkbenchEnglishWord('work'), true)
  assert.equal(isRecognizedEnglishSegment('workspace'), true)
})

test('buildWorkbenchIdentifierSpellDiagnostics skips identifiers with TS unresolved name errors', () => {
  const content = 'console.log(lst)\n'
  const diagnostics = buildWorkbenchIdentifierSpellDiagnostics(content, 'src/app.ts', [
    {
      path: 'src/app.ts',
      severity: 'error',
      code: 2304,
      message: "Cannot find name 'lst'.",
      source: 'typescript',
      range: {
        startLine: 1,
        startColumn: 13,
        endLine: 1,
        endColumn: 16,
      },
    },
  ])

  assert.equal(diagnostics.length, 0)
})

test('buildWorkbenchIdentifierSpellDiagnostics skips identifiers covered by any TS error', () => {
  const content = 'createSeedWorkspace(structuredClone(value))\n'
  const diagnostics = buildWorkbenchIdentifierSpellDiagnostics(content, 'src/app.ts', [
    {
      path: 'src/app.ts',
      severity: 'error',
      code: 2304,
      message: "Cannot find name 'createSeedWorkspace'.",
      source: 'typescript',
      range: {
        startLine: 1,
        startColumn: 1,
        endLine: 1,
        endColumn: 20,
      },
    },
    {
      path: 'src/app.ts',
      severity: 'error',
      code: 2304,
      message: "Cannot find name 'structuredClone'.",
      source: 'typescript',
      range: {
        startLine: 1,
        startColumn: 21,
        endLine: 1,
        endColumn: 36,
      },
    },
  ])

  assert.equal(diagnostics.length, 0)
})

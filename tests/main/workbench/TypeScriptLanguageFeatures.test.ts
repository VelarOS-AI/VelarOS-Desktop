import '../../setup/bunExtensions'

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from 'bun:test'
import type * as ts from 'typescript'
import { ScriptElementKind } from 'typescript'

import {
  buildTypeScriptHoverResult,
  buildTypeScriptInlayHints,
  isTypeScriptDeprecatedDiagnostic,
  shouldDisplayWorkbenchInferredTypeHint,
} from '../../../src/main/workspace/workbench/TypeScriptLanguageFeatures'
import {
  acquireTypeScriptLanguageService,
  clearTypeScriptProjectCache,
} from '../../../src/main/workspace/workbench/TypeScriptProjectHost'

function languageServiceWithQuickInfo(quickInfo: ts.QuickInfo): ts.LanguageService {
  return {
    getQuickInfoAtPosition: () => quickInfo,
  } as ts.LanguageService
}

describe('TypeScript workbench hover', () => {
  test('does not show Quick Info for syntax keywords', () => {
    const content = 'export function demo() { const value = 1 }'
    const service = languageServiceWithQuickInfo({
      kind: ScriptElementKind.functionElement,
      kindModifiers: 'export',
      textSpan: { start: 16, length: 4 },
      displayParts: [{ text: 'function demo(): void', kind: 'text' }],
    })

    for (const keyword of ['export', 'function', 'const']) {
      const hover = buildTypeScriptHoverResult({
        service,
        fileName: '/project/main.ts',
        content,
        position: { offset: content.indexOf(keyword) },
      })

      expect(hover).toBeNull()
    }
  })

  test('keeps Quick Info for declared symbols', () => {
    const hover = buildTypeScriptHoverResult({
      service: languageServiceWithQuickInfo({
        kind: ScriptElementKind.constElement,
        kindModifiers: '',
        textSpan: { start: 13, length: 5 },
        displayParts: [{ text: 'const value: 1', kind: 'text' }],
      }),
      fileName: '/project/main.ts',
      content: 'export const value = 1',
      position: { offset: 13 },
    })

    expect(hover?.displayText).toBe('const value: 1')
  })
})

describe('TypeScript workbench inferred type hints', () => {
  test('returns inferred types while omitting declarations with explicit annotations', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'velaros-ts-inlay-hints-'))
    const fileName = join(projectRoot, 'main.ts')
    const content = [
      'interface Session { isRunning: boolean }',
      'declare const session: Session | null',
      'const canStop = session?.isRunning',
      'const explicit: boolean = session?.isRunning ?? false',
      'const values = [session].map((entry) => entry?.isRunning)',
      '',
    ].join('\n')
    writeFileSync(fileName, content)

    clearTypeScriptProjectCache(projectRoot)
    const { service } = acquireTypeScriptLanguageService(
      projectRoot,
      fileName,
      [fileName],
      new Map([[fileName, content]])
    )
    const hints = buildTypeScriptInlayHints({
      service,
      fileName,
      content,
      ranges: [{ from: 0, to: content.length }],
    })

    expect(hints.some((hint) => hint.position.offset === content.indexOf('canStop') + 7)).toBe(true)
    expect(hints.some((hint) => hint.position.offset === content.indexOf('explicit') + 8)).toBe(
      false
    )
    expect(hints.some((hint) => hint.text.includes('Session'))).toBe(true)
    expect(hints.every((hint) => hint.kind === 'type')).toBe(true)
  })

  test('asks TypeScript only for the requested viewport ranges', () => {
    const requestedSpans: ts.TextSpan[] = []
    const content = 'const first = true\n'.repeat(500)
    const service = {
      provideInlayHints: (_fileName: string, span: ts.TextSpan) => {
        requestedSpans.push(span)
        return []
      },
    } as ts.LanguageService

    buildTypeScriptInlayHints({
      service,
      fileName: '/project/main.ts',
      content,
      ranges: [
        { from: 100, to: 240 },
        { from: 500, to: 620 },
      ],
    })

    expect(requestedSpans).toEqual([
      { start: 100, length: 140 },
      { start: 500, length: 120 },
    ])
  })

  test('only keeps primitives, wrappers and simple named types', () => {
    expect(shouldDisplayWorkbenchInferredTypeHint(': boolean')).toBe(true)
    expect(shouldDisplayWorkbenchInferredTypeHint(': WorkbenchDirectoryEntry')).toBe(true)
    expect(shouldDisplayWorkbenchInferredTypeHint(': Nullable<TreeApi<FileTreeNodeData>>')).toBe(
      true
    )
    expect(shouldDisplayWorkbenchInferredTypeHint(': ReadonlySet<string>')).toBe(true)
    expect(shouldDisplayWorkbenchInferredTypeHint(': string | null')).toBe(true)
    expect(shouldDisplayWorkbenchInferredTypeHint(': "file" | "directory"')).toBe(true)

    expect(shouldDisplayWorkbenchInferredTypeHint(': (path: string) => Promise<void>')).toBe(false)
    expect(
      shouldDisplayWorkbenchInferredTypeHint(
        ': RefObject<(path: Nullable<string>) => Promise<WorkbenchDirectoryEntry>>'
      )
    ).toBe(false)
    expect(
      shouldDisplayWorkbenchInferredTypeHint(': RefObject<Nullable<TreeApi<FileTreeNodeData>>>')
    ).toBe(false)
    expect(shouldDisplayWorkbenchInferredTypeHint(': { path: string; open: boolean }')).toBe(false)
    expect(shouldDisplayWorkbenchInferredTypeHint(': Foo["bar"]')).toBe(false)
    expect(shouldDisplayWorkbenchInferredTypeHint(': typeof import("./runtime")')).toBe(false)
  })
})

describe('TypeScript workbench deprecated diagnostics', () => {
  test('recognizes deprecated references from TypeScript suggestion diagnostics', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'velaros-ts-deprecated-'))
    const fileName = join(projectRoot, 'main.ts')
    const content = [
      '/** @deprecated Use current instead. */',
      'function legacy(): void {}',
      'legacy()',
      '',
    ].join('\n')
    writeFileSync(fileName, content)

    clearTypeScriptProjectCache(projectRoot)
    const { service } = acquireTypeScriptLanguageService(
      projectRoot,
      fileName,
      [fileName],
      new Map([[fileName, content]])
    )
    const diagnostic = service
      .getSuggestionDiagnostics(fileName)
      .find((entry) => entry.start === content.lastIndexOf('legacy'))

    expect(diagnostic).toBeDefined()
    expect(isTypeScriptDeprecatedDiagnostic(diagnostic!)).toBe(true)
  })
})

import { describe, expect, test } from 'bun:test'

import type { WorkbenchLanguageServiceDiagnostic } from '@velaros/core/types'

import { getWorkbenchFileDiagnosticView } from '../../../src/renderer/src/features/workbench/models/editor/workbenchLanguageServiceInsightsModel'

const DiagnosticFixture = {
  path: 'src/current.ts',
  severity: 'error',
  message: "Cannot find name 'WorldError'.",
  source: 'typescript',
  code: 2304,
  range: {
    startLine: 1,
    startColumn: 14,
    endLine: 1,
    endColumn: 24,
  },
} satisfies WorkbenchLanguageServiceDiagnostic

describe('workbench language service insights model', () => {
  test('hides stale selected-file diagnostics while that file is being analyzed', () => {
    const diagnosticsByPath = new Map<string, readonly WorkbenchLanguageServiceDiagnostic[]>([
      ['src/current.ts', [DiagnosticFixture]],
    ])

    const view = getWorkbenchFileDiagnosticView({
      path: 'src/current.ts',
      diagnosticsByPath,
      diagnosticsPendingPaths: new Set(['src/current.ts']),
    })

    expect(view).toEqual({
      diagnostics: [],
      isPending: true,
    })
  })

  test('returns diagnostics once the selected file is no longer pending', () => {
    const diagnosticsByPath = new Map<string, readonly WorkbenchLanguageServiceDiagnostic[]>([
      ['src/current.ts', [DiagnosticFixture]],
    ])

    const view = getWorkbenchFileDiagnosticView({
      path: 'src/current.ts',
      diagnosticsByPath,
      diagnosticsPendingPaths: new Set(),
    })

    expect(view).toEqual({
      diagnostics: [DiagnosticFixture],
      isPending: false,
    })
  })
})

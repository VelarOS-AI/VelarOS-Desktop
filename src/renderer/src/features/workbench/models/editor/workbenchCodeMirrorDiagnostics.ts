import { forEachDiagnostic, setDiagnosticsEffect, type Diagnostic } from '@codemirror/lint'
import { Prec, RangeSetBuilder, type EditorState } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  type DecorationSet,
  type Extension,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view'

import type { WorkbenchLanguageServiceDiagnostic } from '@velaros/core/types'

import { diagnosticToCodeMirrorLintRange, languageServiceRangeToOffsets } from '@/features/workbench/models/editor/workbenchCodeMirrorLanguageService'
import { isRecognizedEnglishSegment } from '@/features/workbench/models/editor/workbenchEnglishWordSet'

/** TypeScript diagnostics for unused locals, imports, and parameters. */
export const WORKBENCH_TS_UNUSED_DIAGNOSTIC_CODES = new Set([
  6133, // 'x' is declared but its value is never read.
  6192, // All imports in import declaration are unused.
  6196, // 'x' is declared but never used.
  6198, // All destructured elements are unused.
])

/** TypeScript diagnostics for unresolved identifiers (show red foreground). */
export const WORKBENCH_TS_UNRESOLVED_NAME_DIAGNOSTIC_CODES = new Set([
  2304, // Cannot find name 'x'.
  2552, // Cannot find name 'x'. Did you mean 'y'?
  2662, // Cannot find name 'x'. Did you mean the static member 'y'?
  2663, // Cannot find name 'x'. Did you mean the type 'y'?
  2580, // Cannot find name 'x'. Do you need to install type definitions...?
])

const UNRESOLVED_NAME_MESSAGE_PATTERN = /^Cannot find name /

const IDENTIFIER_PATTERN = /\b[A-Za-z_$][\w$]*\b/g

export function isWorkbenchUnusedVariableDiagnosticCode(code: Nullable<number>): boolean {
  return isPresent(code) && WORKBENCH_TS_UNUSED_DIAGNOSTIC_CODES.has(code)
}

export function isWorkbenchUnresolvedNameDiagnosticCode(code: Nullable<number>): boolean {
  return isPresent(code) && WORKBENCH_TS_UNRESOLVED_NAME_DIAGNOSTIC_CODES.has(code)
}

export function isWorkbenchUnresolvedNameDiagnostic(
  diagnostic: Pick<WorkbenchLanguageServiceDiagnostic, 'code' | 'severity' | 'message' | 'source'>
): boolean {
  if (isWorkbenchUnresolvedNameDiagnosticCode(diagnostic.code)) return true

  return (
    diagnostic.severity === 'error' &&
    diagnostic.source === 'typescript' &&
    UNRESOLVED_NAME_MESSAGE_PATTERN.test(diagnostic.message)
  )
}

export function mapWorkbenchDiagnosticToCodeMirror(
  state: EditorState,
  diagnostic: WorkbenchLanguageServiceDiagnostic
): Nullable<Diagnostic> {
  const range = diagnosticToCodeMirrorLintRange(state, diagnostic)
  if (!range) return null

  if (isWorkbenchUnusedVariableDiagnosticCode(diagnostic.code)) {
    return {
      from: range.from,
      to: range.to,
      severity: 'info',
      markClass: ' cm-workbenchUnusedVariable',
      message: range.message,
      source: diagnostic.source ?? 'typescript',
    }
  }

  if (diagnostic.source === 'spellcheck') {
    return {
      from: range.from,
      to: range.to,
      severity: 'info',
      markClass: ' cm-workbenchSpelling',
      message: range.message,
      source: 'spellcheck',
    }
  }

  if (isWorkbenchUnresolvedNameDiagnostic(diagnostic)) {
    return {
      from: range.from,
      to: range.to,
      severity: 'error',
      markClass: ' cm-workbenchErrorIdentifier',
      message: range.message,
      source: diagnostic.source ?? 'typescript',
    }
  }

  return {
    from: range.from,
    to: range.to,
    severity: range.severity,
    message: range.message,
    source: diagnostic.source,
  }
}

const WORKBENCH_ERROR_IDENTIFIER_COLOR = 'var(--workbench-editor-diagnostic-error-fg, #8b0000)'
const WORKBENCH_UNUSED_VARIABLE_COLOR = 'var(--workbench-editor-unused-fg, #6e7681)'

const ERROR_IDENTIFIER_FOREGROUND_MARK = Decoration.mark({
  class: 'cm-workbenchErrorIdentifier',
  attributes: {
    style: `color: ${WORKBENCH_ERROR_IDENTIFIER_COLOR}`,
  },
})
const UNUSED_VARIABLE_FOREGROUND_MARK = Decoration.mark({
  class: 'cm-workbenchUnusedVariable',
  attributes: {
    style: `color: ${WORKBENCH_UNUSED_VARIABLE_COLOR}`,
  },
})

function diagnosticForegroundMark(diagnostic: Diagnostic): Nullable<Decoration> {
  const markClass = diagnostic.markClass?.trim() ?? ''
  if (!markClass) return null
  if (markClass.includes('cm-workbenchErrorIdentifier')) return ERROR_IDENTIFIER_FOREGROUND_MARK
  if (markClass.includes('cm-workbenchUnusedVariable')) return UNUSED_VARIABLE_FOREGROUND_MARK
  return null
}

export function buildWorkbenchDiagnosticForegroundDecorations(
  diagnostics: readonly Diagnostic[]
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const sorted = [...diagnostics].sort((left, right) => left.from - right.from || left.to - right.to)

  for (const diagnostic of sorted) {
    const mark = diagnosticForegroundMark(diagnostic)
    if (!mark || diagnostic.from >= diagnostic.to) continue
    builder.add(diagnostic.from, diagnostic.to, mark)
  }

  return builder.finish()
}

function diagnosticForegroundNeedsSync(update: ViewUpdate): boolean {
  if (update.docChanged || update.geometryChanged) return true

  return update.transactions.some((transaction) =>
    transaction.effects.some((effect) => effect.is(setDiagnosticsEffect))
  )
}

function collectDiagnosticsForForeground(view: EditorView): Diagnostic[] {
  const diagnostics: Diagnostic[] = []

  forEachDiagnostic(view.state, (diagnostic, from, to) => {
    diagnostics.push({ ...diagnostic, from, to })
  })

  return diagnostics
}

export function createWorkbenchDiagnosticForegroundExtension(): Extension {
  return Prec.highest(
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet

        constructor(private readonly view: EditorView) {
          this.decorations = buildWorkbenchDiagnosticForegroundDecorations(
            collectDiagnosticsForForeground(view)
          )
        }

        update(update: ViewUpdate): void {
          if (!diagnosticForegroundNeedsSync(update)) return

          this.decorations = buildWorkbenchDiagnosticForegroundDecorations(
            collectDiagnosticsForForeground(update.view)
          )
        }
      },
      {
        decorations: (plugin) => plugin.decorations,
      }
    )
  )
}

interface IdentifierSegment {
  text: string
  start: number
  end: number
}

function splitIdentifierSegments(identifier: string): IdentifierSegment[] {
  const segments: IdentifierSegment[] = []
  const pattern = /[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+/g
  let match = pattern.exec(identifier)

  while (match) {
    segments.push({
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
    })
    match = pattern.exec(identifier)
  }

  return segments
}

function isAllLowercaseIdentifier(identifier: string): boolean {
  return identifier === identifier.toLowerCase()
}

function isPascalCaseIdentifier(identifier: string): boolean {
  return /^[A-Z]/.test(identifier)
}

function isLikelyMisspelledCamelCaseSegment(
  segment: IdentifierSegment,
  segmentIndex: number,
  identifier: string
): boolean {
  if (segmentIndex === 0) return false
  if (isPascalCaseIdentifier(identifier)) return false

  const { text } = segment
  // TitleCase interior segment (4+ chars) or lowercase interior segment (4+ chars).
  const isTitleCaseSegment = /^[A-Z][a-z]{3,}$/.test(text)
  const isLowercaseSegment = /^[a-z]{4,}$/.test(text)
  if (!isTitleCaseSegment && !isLowercaseSegment) return false

  return !isRecognizedEnglishSegment(text)
}

function rangesOverlap(
  leftFrom: number,
  leftTo: number,
  rightFrom: number,
  rightTo: number
): boolean {
  return leftFrom < rightTo && rightFrom < leftTo
}

function lineColumnFromOffset(
  content: string,
  offset: number
): { line: number; column: number } {
  const before = content.slice(0, offset)
  const line = before.split('\n').length
  const lastNewline = before.lastIndexOf('\n')
  return {
    line,
    column: lastNewline === -1 ? offset + 1 : offset - lastNewline,
  }
}

function isOffsetInsideCommentOrString(content: string, offset: number): boolean {
  let index = 0
  let mode: 'code' | 'line-comment' | 'block-comment' | 'single-string' | 'double-string' | 'template' =
    'code'

  while (index < content.length) {
    const char = content[index]
    const next = content[index + 1]

    if (mode === 'line-comment') {
      if (char === '\n') mode = 'code'
      index++
      continue
    }

    if (mode === 'block-comment') {
      if (char === '*' && next === '/') {
        index += 2
        mode = 'code'
        continue
      }
      index++
      continue
    }

    if (mode === 'single-string') {
      if (char === '\\') {
        index += 2
        continue
      }
      if (char === "'") {
        mode = 'code'
      }
      index++
      continue
    }

    if (mode === 'double-string') {
      if (char === '\\') {
        index += 2
        continue
      }
      if (char === '"') {
        mode = 'code'
      }
      index++
      continue
    }

    if (mode === 'template') {
      if (char === '\\') {
        index += 2
        continue
      }
      if (char === '`') {
        mode = 'code'
      }
      index++
      continue
    }

    if (char === '/' && next === '/') {
      if (offset >= index) mode = 'line-comment'
      index += 2
      continue
    }

    if (char === '/' && next === '*') {
      if (offset >= index) mode = 'block-comment'
      index += 2
      continue
    }

    if (char === "'") {
      if (offset >= index) mode = 'single-string'
      index++
      continue
    }

    if (char === '"') {
      if (offset >= index) mode = 'double-string'
      index++
      continue
    }

    if (char === '`') {
      if (offset >= index) mode = 'template'
      index++
      continue
    }

    index++
  }

  return mode !== 'code'
}

export function buildWorkbenchIdentifierSpellDiagnostics(
  content: string,
  path: string,
  existingDiagnostics: readonly WorkbenchLanguageServiceDiagnostic[] = []
): WorkbenchLanguageServiceDiagnostic[] {
  const blockedSpellCheckRanges = existingDiagnostics
    .filter(
      (diagnostic) =>
        diagnostic.severity === 'error' &&
        (diagnostic.source === 'typescript' || isWorkbenchUnresolvedNameDiagnostic(diagnostic))
    )
    .map((diagnostic) => languageServiceRangeToOffsets(content, diagnostic.range))
    .filter((range): range is { from: number; to: number } => isPresent(range))

  const diagnostics: WorkbenchLanguageServiceDiagnostic[] = []
  IDENTIFIER_PATTERN.lastIndex = 0
  let match = IDENTIFIER_PATTERN.exec(content)

  while (match) {
    const identifier = match[0]
    const identifierStart = match.index
    const identifierEnd = identifierStart + identifier.length

    if (isOffsetInsideCommentOrString(content, identifierStart)) {
      match = IDENTIFIER_PATTERN.exec(content)
      continue
    }

    if (isAllLowercaseIdentifier(identifier) || isPascalCaseIdentifier(identifier)) {
      match = IDENTIFIER_PATTERN.exec(content)
      continue
    }

    if (
      blockedSpellCheckRanges.some((range) =>
        rangesOverlap(identifierStart, identifierEnd, range.from, range.to)
      )
    ) {
      match = IDENTIFIER_PATTERN.exec(content)
      continue
    }

    const segments = splitIdentifierSegments(identifier)
    for (const [segmentIndex, segment] of segments.entries()) {
      if (!isLikelyMisspelledCamelCaseSegment(segment, segmentIndex, identifier)) continue

      const startOffset = identifierStart + segment.start
      const endOffset = identifierStart + segment.end
      const start = lineColumnFromOffset(content, startOffset)
      const end = lineColumnFromOffset(content, endOffset)

      diagnostics.push({
        path,
        severity: 'info',
        source: 'spellcheck',
        message: `"${segment.text}" is not a recognized word`,
        range: {
          startLine: start.line,
          startColumn: start.column,
          endLine: end.line,
          endColumn: end.column,
        },
      })
    }

    match = IDENTIFIER_PATTERN.exec(content)
  }

  return diagnostics
}

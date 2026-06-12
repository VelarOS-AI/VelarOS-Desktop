import type { Diagnostic } from '@codemirror/lint'
import { forEachDiagnostic } from '@codemirror/lint'
import { highlightSelectionMatches } from '@codemirror/search'
import type { Extension } from '@codemirror/state'
import { type EditorState, RangeSet } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  hoverTooltip,
  type Tooltip,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view'

import type {
  WorkbenchLanguageServiceDisplayPartKind,
  WorkbenchLanguageServiceDocumentHighlight,
  WorkbenchLanguageServiceHoverResult,
  WorkbenchLanguageServiceLocation,
  WorkbenchLanguageServiceSignatureHelpResult,
} from '@velaros/core/types'

import {
  buildWorkbenchLanguageServiceRequestBase,
  languageServiceRangeToOffsets,
  usesWorkbenchTypeScriptLanguageService,
} from '@/features/workbench/models/editor/workbenchCodeMirrorLanguageService'
import {
  appendWorkbenchEditorHoverText,
  type WorkbenchEditorHoverPartStyle,
} from '@/features/workbench/models/editor/workbenchEditorHoverHighlight'
import {
  getWorkbenchLanguageServiceDocumentHighlights,
  getWorkbenchLanguageServiceHover,
  getWorkbenchLanguageServiceReferences,
  getWorkbenchLanguageServiceSignatureHelp,
} from '@/features/workbench/models/editor/workbenchLanguageServiceIpc'
import type { WorkbenchOpenEditorTab } from '@/features/workbench/types/workbenchTypes'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchLanguageServiceEditorContext {
  projectRoot: string
  path: Nullable<string>
  language: string
  openTabs: readonly WorkbenchOpenEditorTab[]
}

/** VS Code-style word occurrence highlighting when the selection is empty. */
export const workbenchSelectionMatchHighlight = highlightSelectionMatches({
  highlightWordAroundCursor: true,
})

function positionLineColumnFromState(
  state: EditorState,
  pos: number
): { line: number; column: number; offset: number } {
  const offset = Math.min(Math.max(0, pos), state.doc.length)
  const line = state.doc.lineAt(offset)
  return { line: line.number, column: offset - line.from + 1, offset }
}

function buildLanguageServiceRequest(
  view: EditorView,
  context: WorkbenchLanguageServiceEditorContext,
  position: number
) {
  const path = context.path
  if (!path) return null

  return {
    ...buildWorkbenchLanguageServiceRequestBase({
      projectRoot: context.projectRoot,
      path,
      language: context.language,
      content: view.state.doc.toString(),
      openTabs: context.openTabs,
    }),
    position: positionLineColumnFromState(view.state, position),
  }
}

interface WorkbenchEditorHoverDiagnosticRange {
  diagnostics: Diagnostic[]
  from: number
  to: number
}

interface WorkbenchEditorHoverSymbolFallback {
  word: string
  path: string
  line: number
  column: number
}

const DIAGNOSTIC_SEVERITY_ORDER: Record<Diagnostic['severity'], number> = {
  error: 0,
  warning: 1,
  info: 2,
  hint: 3,
}

export function collectDiagnosticsAtPosition(
  view: EditorView,
  pos: number
): Nullable<WorkbenchEditorHoverDiagnosticRange> {
  const diagnostics: Diagnostic[] = []
  let from = pos
  let to = pos

  forEachDiagnostic(view.state, (diagnostic, diagnosticFrom, diagnosticTo) => {
    if (pos < diagnosticFrom || pos > diagnosticTo) return

    if (diagnostics.isEmpty) {
      from = diagnosticFrom
      to = diagnosticTo
    } else {
      from = Math.min(from, diagnosticFrom)
      to = Math.max(to, diagnosticTo)
    }

    if (!diagnostics.includes(diagnostic)) {
      diagnostics.push(diagnostic)
    }
  })

  if (diagnostics.isEmpty) return null

  diagnostics.sort(
    (left, right) =>
      DIAGNOSTIC_SEVERITY_ORDER[left.severity] - DIAGNOSTIC_SEVERITY_ORDER[right.severity]
  )

  return { diagnostics, from, to }
}

function appendEditorSymbolTooltipSection(wrapper: HTMLElement): void {
  const divider = document.createElement('div')
  divider.className = styles.editorSymbolTooltipDivider
  wrapper.append(divider)
}

const HOVER_PART_CLASS: Readonly<Record<WorkbenchEditorHoverPartStyle, string>> = {
  keyword: styles.editorSymbolTooltipPartKeyword,
  type: styles.editorSymbolTooltipPartType,
  name: styles.editorSymbolTooltipPartName,
  function: styles.editorSymbolTooltipPartFunction,
  number: styles.editorSymbolTooltipPartNumber,
  string: styles.editorSymbolTooltipPartString,
  operator: styles.editorSymbolTooltipPartOperator,
  punctuation: styles.editorSymbolTooltipPartPunctuation,
  plain: styles.editorSymbolTooltipPartPlain,
  link: styles.editorSymbolTooltipPartLink,
  location: styles.editorSymbolTooltipPartLocation,
}

function hoverPartClassName(style: WorkbenchEditorHoverPartStyle): string {
  return HOVER_PART_CLASS[style]
}

function createHighlightedHoverSection(
  className: string,
  {
    parts,
    fallbackText,
  }: {
    parts?: ReadonlyArray<{ text: string; kind: WorkbenchLanguageServiceDisplayPartKind }>
    fallbackText: string
  }
): HTMLElement {
  const section = document.createElement('div')
  section.className = className
  appendWorkbenchEditorHoverText(section, {
    parts,
    fallbackText,
    partClassName: hoverPartClassName,
  })
  return section
}

export function buildWorkbenchEditorHoverDom({
  hover = null,
  diagnostics = [],
  symbolFallback = null,
}: {
  hover?: Nullable<WorkbenchLanguageServiceHoverResult>
  diagnostics?: readonly Diagnostic[]
  symbolFallback?: Nullable<WorkbenchEditorHoverSymbolFallback>
}): HTMLElement {
  const wrapper = document.createElement('div')
  wrapper.className = styles.editorSymbolTooltip
  wrapper.addEventListener(
    'wheel',
    (event) => {
      event.stopPropagation()
    },
    { passive: true }
  )

  if (diagnostics.length > 0) {
    const diagnosticSection = document.createElement('div')
    diagnosticSection.className = styles.editorSymbolTooltipDiagnostics

    for (const diagnostic of diagnostics) {
      const item = document.createElement('div')
      item.className = styles.editorSymbolTooltipDiagnostic
      item.dataset.severity = diagnostic.severity
      appendWorkbenchEditorHoverText(item, {
        fallbackText: diagnostic.message,
        partClassName: hoverPartClassName,
      })
      diagnosticSection.append(item)
    }

    wrapper.append(diagnosticSection)
  }

  if (hover) {
    if (diagnostics.length > 0) {
      appendEditorSymbolTooltipSection(wrapper)
    }

    wrapper.append(
      createHighlightedHoverSection(styles.editorSymbolTooltipTitle, {
        parts: hover.displayParts,
        fallbackText: hover.displayText,
      })
    )

    if (hover.documentation || hover.documentationParts?.length) {
      wrapper.append(
        createHighlightedHoverSection(styles.editorSymbolTooltipDocs, {
          parts: hover.documentationParts,
          fallbackText: hover.documentation ?? '',
        })
      )
    }

    if (hover.tags?.length) {
      wrapper.append(
        createHighlightedHoverSection(styles.editorSymbolTooltipLocation, {
          fallbackText: hover.tags.join(' · '),
        })
      )
    }
  } else if (symbolFallback) {
    if (diagnostics.length > 0) {
      appendEditorSymbolTooltipSection(wrapper)
    }

    wrapper.append(
      createHighlightedHoverSection(styles.editorSymbolTooltipTitle, {
        fallbackText: symbolFallback.word,
      })
    )

    wrapper.append(
      createHighlightedHoverSection(styles.editorSymbolTooltipLocation, {
        fallbackText: `${symbolFallback.path}:${symbolFallback.line}:${symbolFallback.column}`,
      })
    )
  }

  return wrapper
}

function buildSignatureHelpDom(signatureHelp: WorkbenchLanguageServiceSignatureHelpResult): HTMLElement {
  const wrapper = document.createElement('div')
  wrapper.className = styles.editorSignatureTooltip

  const activeSignature = signatureHelp.signatures[signatureHelp.activeSignature]
  if (!activeSignature) return wrapper

  const signatureLine = document.createElement('div')
  signatureLine.className = styles.editorSignatureTooltipSignature
  signatureLine.textContent = activeSignature.label
  wrapper.append(signatureLine)

  const activeParameter = activeSignature.parameters[signatureHelp.activeParameter]
  if (activeParameter?.documentation) {
    const parameterDocs = document.createElement('div')
    parameterDocs.className = styles.editorSignatureTooltipParameter
    parameterDocs.textContent = `${activeParameter.label}: ${activeParameter.documentation}`
    wrapper.append(parameterDocs)
  } else if (activeSignature.documentation) {
    const docs = document.createElement('div')
    docs.className = styles.editorSignatureTooltipParameter
    docs.textContent = activeSignature.documentation
    wrapper.append(docs)
  }

  return wrapper
}

function shouldRequestSignatureHelp(state: EditorState, position: number): boolean {
  const line = state.doc.lineAt(position)
  const before = line.text.slice(0, position - line.from)
  return /[(,]\s*$/.test(before)
}

export function createWorkbenchLanguageServiceHoverTooltip(
  context: WorkbenchLanguageServiceEditorContext,
  fallbackHover?: (view: EditorView, position: number) => Tooltip | null
): Extension {
  let requestGeneration = 0

  return hoverTooltip(
    async (view, position): Promise<Tooltip | null> => {
      const diagnosticRange = collectDiagnosticsAtPosition(view, position)
      let hover: Nullable<WorkbenchLanguageServiceHoverResult> = null

      if (context.path && usesWorkbenchTypeScriptLanguageService(context.path)) {
        const request = buildLanguageServiceRequest(view, context, position)
        if (request) {
          const generation = ++requestGeneration
          const result = await getWorkbenchLanguageServiceHover(request)
          if (generation !== requestGeneration) return null
          hover = result.ok ? result.data.hover : null
        }
      }

      if (!diagnosticRange && !hover) return fallbackHover?.(view, position) ?? null

      return {
        pos: diagnosticRange?.from ?? position,
        end: diagnosticRange?.to ?? Math.min(position + 1, view.state.doc.length),
        above: true,
        create: () => ({
          dom: buildWorkbenchEditorHoverDom({
            hover,
            diagnostics: diagnosticRange?.diagnostics,
          }),
        }),
      }
    },
    { hoverTime: 420 }
  )
}

function buildDocumentHighlightDecorations(
  view: EditorView,
  highlights: readonly WorkbenchLanguageServiceDocumentHighlight[]
): DecorationSet {
  const content = view.state.doc.toString()
  const readMark = Decoration.mark({ class: 'cm-workbenchDocumentHighlightRead' })
  const writeMark = Decoration.mark({ class: 'cm-workbenchDocumentHighlightWrite' })
  const ranges: Array<{ from: number; to: number; value: Decoration }> = []

  for (const highlight of highlights) {
    const range = languageServiceRangeToOffsets(content, highlight.range)
    if (!range || range.from === range.to) continue

    ranges.push({
      from: range.from,
      to: range.to,
      value: highlight.kind === 'write' ? writeMark : readMark,
    })
  }

  ranges.sort((left, right) => left.from - right.from)
  return Decoration.set(ranges, true)
}

export function createWorkbenchDocumentHighlightsExtension(
  context: WorkbenchLanguageServiceEditorContext
): Extension {
  let requestGeneration = 0
  let refreshTimer: ReturnType<typeof setTimeout> | null = null

  return ViewPlugin.fromClass(
    class {
      decorations = Decoration.none

      constructor(readonly view: EditorView) {
        this.scheduleRefresh()
      }

      public update(update: ViewUpdate): void {
        if (update.selectionSet || update.docChanged) {
          this.scheduleRefresh()
        }
      }

      public destroy(): void {
        if (refreshTimer) clearTimeout(refreshTimer)
      }

      public scheduleRefresh(): void {
        if (refreshTimer) clearTimeout(refreshTimer)

        refreshTimer = setTimeout(() => {
          refreshTimer = null
          void this.refresh()
        }, 180)
      }

      public async refresh(): Promise<void> {
        const path = context.path
        if (!path || !usesWorkbenchTypeScriptLanguageService(path)) {
          if (this.decorations.size > 0) {
            this.decorations = Decoration.none
            this.view.dispatch()
          }
          return
        }

        const position = this.view.state.selection.main.head
        const request = buildLanguageServiceRequest(this.view, context, position)
        if (!request) return

        const generation = ++requestGeneration
        const result = await getWorkbenchLanguageServiceDocumentHighlights(request)
        if (generation !== requestGeneration || !result.ok) return

        const nextDecorations = buildDocumentHighlightDecorations(
          this.view,
          result.data.highlights
        )
        if (RangeSet.eq([this.decorations], [nextDecorations])) return

        this.decorations = nextDecorations
        this.view.dispatch()
      }
    },
    { decorations: (plugin) => plugin.decorations }
  )
}

export function createWorkbenchSignatureHelpExtension(
  context: WorkbenchLanguageServiceEditorContext
): Extension {
  let requestGeneration = 0
  let tooltip: HTMLElement | null = null

  return ViewPlugin.fromClass(
    class {
      constructor(readonly view: EditorView) {
        void this.sync()
      }

      public update(update: ViewUpdate): void {
        if (update.docChanged || update.selectionSet) {
          void this.sync()
        }
      }

      public destroy(): void {
        tooltip?.remove()
        tooltip = null
      }

      public async sync(): Promise<void> {
        const path = context.path
        const position = this.view.state.selection.main.head
        if (!path || !usesWorkbenchTypeScriptLanguageService(path)) {
          this.hide()
          return
        }

        if (!shouldRequestSignatureHelp(this.view.state, position)) {
          this.hide()
          return
        }

        const request = buildLanguageServiceRequest(this.view, context, position)
        if (!request) {
          this.hide()
          return
        }

        const generation = ++requestGeneration
        const result = await getWorkbenchLanguageServiceSignatureHelp(request)
        if (generation !== requestGeneration) return

        const signatureHelp = result.ok ? result.data.signatureHelp : null
        if (!signatureHelp || signatureHelp.signatures.isEmpty) {
          this.hide()
          return
        }

        this.show(signatureHelp, position)
      }

      public show(signatureHelp: WorkbenchLanguageServiceSignatureHelpResult, position: number): void {
        if (!tooltip) {
          tooltip = document.createElement('div')
          tooltip.className = styles.editorSignatureTooltipHost
          this.view.dom.append(tooltip)
        }

        tooltip.replaceChildren(buildSignatureHelpDom(signatureHelp))
        const coords = this.view.coordsAtPos(position)
        if (!coords) return

        const editorRect = this.view.dom.getBoundingClientRect()
        tooltip.style.left = `${coords.left - editorRect.left}px`
        tooltip.style.top = `${coords.top - editorRect.top - tooltip.offsetHeight - 8}px`
        tooltip.style.display = 'block'
      }

      public hide(): void {
        if (!tooltip) return
        tooltip.style.display = 'none'
      }
    }
  )
}

export async function findWorkbenchLanguageServiceReferences({
  view,
  context,
  position,
}: {
  view: EditorView
  context: WorkbenchLanguageServiceEditorContext
  position: number
}): Promise<readonly WorkbenchLanguageServiceLocation[]> {
  const path = context.path
  if (!path || !usesWorkbenchTypeScriptLanguageService(path)) return []

  const request = buildLanguageServiceRequest(view, context, position)
  if (!request) return []

  const result = await getWorkbenchLanguageServiceReferences(request)
  return result.ok ? result.data.locations : []
}

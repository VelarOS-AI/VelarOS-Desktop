import type { Extension } from '@codemirror/state'
import { EditorState } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  hoverTooltip,
  type Tooltip,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view'

import type {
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

export function buildLanguageServiceHoverDom(hover: WorkbenchLanguageServiceHoverResult): HTMLElement {
  const wrapper = document.createElement('div')
  wrapper.className = styles.editorSymbolTooltip

  const title = document.createElement('div')
  title.className = styles.editorSymbolTooltipTitle
  title.textContent = hover.displayText

  wrapper.append(title)

  if (hover.documentation) {
    const docs = document.createElement('div')
    docs.className = styles.editorSymbolTooltipDocs
    docs.textContent = hover.documentation
    wrapper.append(docs)
  }

  if (hover.tags?.length) {
    const tags = document.createElement('div')
    tags.className = styles.editorSymbolTooltipLocation
    tags.textContent = hover.tags.join(' · ')
    wrapper.append(tags)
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
      if (!context.path || !usesWorkbenchTypeScriptLanguageService(context.path)) {
        return fallbackHover?.(view, position) ?? null
      }

      const request = buildLanguageServiceRequest(view, context, position)
      if (!request) return fallbackHover?.(view, position) ?? null

      const generation = ++requestGeneration
      const result = await getWorkbenchLanguageServiceHover(request)
      if (generation !== requestGeneration) return null

      const hover = result.ok ? result.data.hover : null
      if (hover) {
        const rangeStart = position
        const rangeEnd = Math.min(position + 1, view.state.doc.length)
        return {
          pos: rangeStart,
          end: rangeEnd,
          above: true,
          create: () => ({
            dom: buildLanguageServiceHoverDom(hover),
          }),
        }
      }

      return fallbackHover?.(view, position) ?? null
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

      update(update: ViewUpdate): void {
        if (update.selectionSet || update.docChanged) {
          this.scheduleRefresh()
        }
      }

      destroy(): void {
        if (refreshTimer) clearTimeout(refreshTimer)
      }

      scheduleRefresh(): void {
        if (refreshTimer) clearTimeout(refreshTimer)

        refreshTimer = setTimeout(() => {
          refreshTimer = null
          void this.refresh()
        }, 180)
      }

      async refresh(): Promise<void> {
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
        if (nextDecorations.eq(this.decorations)) return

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
        this.sync()
      }

      update(update: ViewUpdate): void {
        if (update.docChanged || update.selectionSet) {
          this.sync()
        }
      }

      destroy(): void {
        tooltip?.remove()
        tooltip = null
      }

      async sync(): Promise<void> {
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

      show(signatureHelp: WorkbenchLanguageServiceSignatureHelpResult, position: number): void {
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

      hide(): void {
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

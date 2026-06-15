import {
  type EditorState,
  type Extension,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  gutter,
  GutterMarker,
  lineNumbers,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view'

class WorkbenchLineNumberMarker extends GutterMarker {
  public override eq(other: GutterMarker): boolean {
    return other instanceof WorkbenchLineNumberMarker
  }

  public override toDOM(): Node {
    const marker = document.createElement('span')
    marker.className = 'cm-workbenchLineNumberMarkerDot'
    return marker
  }
}

const workbenchLineNumberMarker = new WorkbenchLineNumberMarker()
const workbenchLineNumberMarkerLine = Decoration.line({
  class: 'cm-workbenchLineNumberMarkerLine',
})

export const toggleWorkbenchLineNumberMarker = StateEffect.define<number>()

export function workbenchLineNumberToDocumentPosition(
  state: EditorState,
  lineNumber: number
): number {
  return state.doc.line(Math.min(Math.max(1, lineNumber), state.doc.lines)).from
}

export function buildWorkbenchLineNumberMarkerSet(
  state: EditorState,
  lineNumbersToMark: readonly number[]
): RangeSet<GutterMarker> {
  const positions = Array.from(
    new Set(
      lineNumbersToMark.map((lineNumber) =>
        workbenchLineNumberToDocumentPosition(state, lineNumber)
      )
    )
  ).sort((left, right) => left - right)
  const builder = new RangeSetBuilder<GutterMarker>()

  for (const position of positions) {
    builder.add(position, position, workbenchLineNumberMarker)
  }

  return builder.finish()
}

export function collectWorkbenchLineNumberMarkerLines(state: EditorState): number[] {
  const markers = state.field(workbenchLineNumberMarkerField, false)
  if (!markers) return []

  const lines: number[] = []
  markers.between(0, state.doc.length, (from, _to, marker) => {
    if (marker.eq(workbenchLineNumberMarker)) {
      lines.push(state.doc.lineAt(from).number)
    }
  })

  return lines
}

export function buildWorkbenchLineNumberHighlightDecorations(state: EditorState): DecorationSet {
  const markers = state.field(workbenchLineNumberMarkerField, false)
  const builder = new RangeSetBuilder<Decoration>()
  if (!markers) return builder.finish()

  markers.between(0, state.doc.length, (from, _to, marker) => {
    if (marker.eq(workbenchLineNumberMarker)) {
      builder.add(from, from, workbenchLineNumberMarkerLine)
    }
  })

  return builder.finish()
}

function hasWorkbenchLineNumberMarker(markers: RangeSet<GutterMarker>, position: number): boolean {
  let found = false
  markers.between(position, position, (from, _to, marker) => {
    if (from === position && marker.eq(workbenchLineNumberMarker)) {
      found = true
      return false
    }
    return undefined
  })
  return found
}

function hasWorkbenchLineNumberHighlight(decorations: DecorationSet, position: number): boolean {
  let found = false
  decorations.between(position, position, (from, _to, decoration) => {
    if (from === position && decoration === workbenchLineNumberMarkerLine) {
      found = true
      return false
    }
    return undefined
  })
  return found
}

export const workbenchLineNumberMarkerField = StateField.define<RangeSet<GutterMarker>>({
  create() {
    return RangeSet.empty
  },
  update(markers, transaction) {
    let nextMarkers = markers.map(transaction.changes)

    for (const effect of transaction.effects) {
      if (!effect.is(toggleWorkbenchLineNumberMarker)) continue

      const position = workbenchLineNumberToDocumentPosition(transaction.state, effect.value)
      if (hasWorkbenchLineNumberMarker(nextMarkers, position)) {
        nextMarkers = nextMarkers.update({
          filter: (from, _to, marker) => from !== position || !marker.eq(workbenchLineNumberMarker),
        })
      } else {
        nextMarkers = nextMarkers.update({
          add: [workbenchLineNumberMarker.range(position)],
          sort: true,
        })
      }
    }

    return nextMarkers
  },
})

export const workbenchLineNumberHighlightField = StateField.define<DecorationSet>({
  create(state) {
    return buildWorkbenchLineNumberHighlightDecorations(state)
  },
  update(decorations, transaction) {
    let nextDecorations = decorations.map(transaction.changes)

    for (const effect of transaction.effects) {
      if (!effect.is(toggleWorkbenchLineNumberMarker)) continue

      const position = workbenchLineNumberToDocumentPosition(transaction.state, effect.value)
      if (hasWorkbenchLineNumberHighlight(nextDecorations, position)) {
        nextDecorations = nextDecorations.update({
          filter: (from, _to, decoration) =>
            from !== position || decoration !== workbenchLineNumberMarkerLine,
        })
      } else {
        nextDecorations = nextDecorations.update({
          add: [workbenchLineNumberMarkerLine.range(position)],
          sort: true,
        })
      }
    }

    return nextDecorations
  },
  provide: (field) => EditorView.decorations.from(field),
})

/** Fixed overview marker height in px — mirrors diagnostics without using line-block height. */
export const WORKBENCH_LINE_NUMBER_MARKER_OVERVIEW_BAR_HEIGHT_PX = 7

function computeWorkbenchLineNumberMarkerOverviewTopPercent(
  lineBlockTop: number,
  lineBlockHeight: number,
  contentHeight: number
): number {
  if (contentHeight <= 0) return 0

  const lineCenter = lineBlockTop + lineBlockHeight / 2
  const topPx = Math.max(0, lineCenter - WORKBENCH_LINE_NUMBER_MARKER_OVERVIEW_BAR_HEIGHT_PX / 2)
  return (topPx / contentHeight) * 100
}

function renderWorkbenchLineNumberMarkerOverview(view: EditorView, track: HTMLElement): void {
  const markedLines = collectWorkbenchLineNumberMarkerLines(view.state)
  const contentHeight = view.contentHeight
  if (contentHeight <= 0 || markedLines.length === 0) {
    track.replaceChildren()
    return
  }

  const markers = markedLines.map((lineNumber) => {
    const linePosition = view.state.doc.line(lineNumber).from
    const block = view.lineBlockAt(linePosition)
    const marker = document.createElement('div')
    marker.className = 'cm-workbenchLineNumberMarkerOverviewMark'
    marker.style.top = `${computeWorkbenchLineNumberMarkerOverviewTopPercent(
      block.top,
      block.height,
      contentHeight
    )}%`
    marker.style.height = `${WORKBENCH_LINE_NUMBER_MARKER_OVERVIEW_BAR_HEIGHT_PX}px`
    return marker
  })

  track.replaceChildren(...markers)
}

function lineNumberMarkerOverviewNeedsSync(update: ViewUpdate): boolean {
  if (update.docChanged || update.geometryChanged) return true

  return update.transactions.some((transaction) =>
    transaction.effects.some((effect) => effect.is(toggleWorkbenchLineNumberMarker))
  )
}

function createWorkbenchLineNumberMarkerOverviewExtension(): Extension {
  return ViewPlugin.fromClass(
    class {
      private readonly track: HTMLElement

      constructor(private readonly view: EditorView) {
        this.track = document.createElement('div')
        this.track.className = 'cm-workbenchLineNumberMarkerOverview'
        this.track.setAttribute('aria-hidden', 'true')
        view.dom.appendChild(this.track)
        this.sync()
      }

      public update(update: ViewUpdate): void {
        if (lineNumberMarkerOverviewNeedsSync(update)) {
          this.sync()
        }
      }

      public destroy(): void {
        this.track.remove()
      }

      private sync(): void {
        renderWorkbenchLineNumberMarkerOverview(this.view, this.track)
      }
    }
  )
}

function lineNumberFromGutterLine(view: EditorView, line: { from: number }): number {
  return view.state.doc.lineAt(line.from).number
}

function handleLineNumberPointerDown(
  view: EditorView,
  line: { from: number },
  event: MouseEvent
): boolean {
  if (event.button !== 0 || event.defaultPrevented) return false
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false

  view.dispatch({
    effects: toggleWorkbenchLineNumberMarker.of(lineNumberFromGutterLine(view, line)),
    userEvent: 'gutter.marker.toggle',
  })
  view.focus()
  event.preventDefault()
  return true
}

/** 带断点式点击标记的行号 gutter。 */
export const workbenchLineNumbersExtension: Extension = [
  workbenchLineNumberMarkerField,
  workbenchLineNumberHighlightField,
  createWorkbenchLineNumberMarkerOverviewExtension(),
  gutter({
    class: 'cm-workbenchLineNumberMarkerGutter',
    markers: (view) => view.state.field(workbenchLineNumberMarkerField),
  }),
  lineNumbers({
    domEventHandlers: {
      mousedown(view, line, event) {
        if (!(event instanceof MouseEvent)) return false
        return handleLineNumberPointerDown(view, line, event)
      },
    },
  }),
]

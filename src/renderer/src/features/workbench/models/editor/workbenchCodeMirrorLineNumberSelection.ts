import {
  type EditorState,
  type Extension,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from '@codemirror/state'
import { type EditorView, gutter, GutterMarker, lineNumbers } from '@codemirror/view'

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

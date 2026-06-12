import { EditorSelection, type EditorState, type Extension } from '@codemirror/state'
import { type EditorView,lineNumbers } from '@codemirror/view'

export function workbenchLineNumberSelectionRange(
  state: EditorState,
  lineNumber: number
): { from: number; to: number } {
  const line = state.doc.line(Math.min(Math.max(1, lineNumber), state.doc.lines))
  const to = line.number < state.doc.lines ? line.to + 1 : line.to
  return { from: line.from, to }
}

export function buildWorkbenchLineNumberSelection(
  state: EditorState,
  clickedLineNumber: number,
  shiftKey: boolean
): EditorSelection {
  if (!shiftKey) {
    const { from, to } = workbenchLineNumberSelectionRange(state, clickedLineNumber)
    return EditorSelection.single(from, to)
  }

  const anchor = state.selection.main.anchor
  const anchorLineNumber = state.doc.lineAt(anchor).number
  const startLineNumber = Math.min(anchorLineNumber, clickedLineNumber)
  const endLineNumber = Math.max(anchorLineNumber, clickedLineNumber)
  const fromLine = state.doc.line(startLineNumber)
  const toLine = state.doc.line(endLineNumber)
  const from = fromLine.from
  const to = endLineNumber < state.doc.lines ? toLine.to + 1 : toLine.to
  const head = clickedLineNumber < anchorLineNumber ? from : to

  return EditorSelection.create([EditorSelection.range(anchor, head)])
}

export function buildWorkbenchLineNumberDragSelection(
  state: EditorState,
  startLineNumber: number,
  endLineNumber: number,
  shiftKey: boolean
): EditorSelection {
  if (!shiftKey) {
    const start = Math.min(startLineNumber, endLineNumber)
    const end = Math.max(startLineNumber, endLineNumber)
    const fromLine = state.doc.line(start)
    const toLine = state.doc.line(end)
    const from = fromLine.from
    const to = end < state.doc.lines ? toLine.to + 1 : toLine.to
    return EditorSelection.single(from, to)
  }

  return buildWorkbenchLineNumberSelection(state, endLineNumber, true)
}

function lineNumberFromGutterLine(view: EditorView, line: { from: number }): number {
  return view.state.doc.lineAt(line.from).number
}

function dispatchLineNumberSelection(
  view: EditorView,
  selection: EditorSelection,
  userEvent: string
): void {
  view.dispatch({
    selection,
    scrollIntoView: true,
    userEvent,
  })
  view.focus()
}

function handleLineNumberPointerDown(
  view: EditorView,
  line: { from: number },
  event: MouseEvent
): boolean {
  if (event.button !== 0 || event.defaultPrevented) return false
  if (event.altKey || event.ctrlKey || event.metaKey) return false

  const startLineNumber = lineNumberFromGutterLine(view, line)
  let dragActive = true

  const applyDragSelection = (targetLineNumber: number): void => {
    dispatchLineNumberSelection(
      view,
      buildWorkbenchLineNumberDragSelection(
        view.state,
        startLineNumber,
        targetLineNumber,
        event.shiftKey
      ),
      event.shiftKey ? 'select.extend.pointer' : 'select.pointer'
    )
  }

  applyDragSelection(startLineNumber)
  event.preventDefault()

  const handleMouseMove = (moveEvent: MouseEvent): void => {
    if (!dragActive) return

    const position = view.posAtCoords({ x: moveEvent.clientX, y: moveEvent.clientY })
    if (!isPresent(position)) return

    const targetLineNumber = view.state.doc.lineAt(position).number
    applyDragSelection(targetLineNumber)
  }

  const handleMouseUp = (): void => {
    dragActive = false
    window.removeEventListener('mousemove', handleMouseMove)
    window.removeEventListener('mouseup', handleMouseUp)
  }

  window.addEventListener('mousemove', handleMouseMove)
  window.addEventListener('mouseup', handleMouseUp)
  return true
}

/** Line numbers with IDE-style click / shift-click / drag line selection. */
export const workbenchLineNumbersExtension: Extension = lineNumbers({
  domEventHandlers: {
    mousedown(view, line, event) {
      if (!(event instanceof MouseEvent)) return false
      return handleLineNumberPointerDown(view, line, event)
    },
  },
})

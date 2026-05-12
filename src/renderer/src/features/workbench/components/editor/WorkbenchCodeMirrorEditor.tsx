import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  type ReactElement,
} from 'react'
import {
  startCompletion,
  type CompletionContext,
  type CompletionSource,
} from '@codemirror/autocomplete'
import { indentWithTab } from '@codemirror/commands'
import { indentUnit } from '@codemirror/language'
import { Annotation, Compartment, EditorState, RangeSetBuilder } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  keymap,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { basicSetup } from 'codemirror'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import { getWorkbenchEditorLineCount } from '@/features/workbench/models/editor/workbenchEditorModel'
import { buildWorkbenchCodeMirrorCompletionResult } from '@/features/workbench/models/editor/workbenchCodeMirrorCompletions'
import { resolveWorkbenchCodeMirrorLanguage } from '@/features/workbench/models/editor/workbenchCodeMirrorLanguage'
import type { WorkbenchProjectContextIndex } from '@/features/workbench/models/project/workbenchProjectContextIndex'

export interface WorkbenchCodeMirrorEditorHandle {
  focus: () => void
  moveToLine: (line: number, column?: number) => void
  openCompletion: () => void
  selectRange: (from: number, to: number) => void
}

interface WorkbenchCodeMirrorEditorProps {
  path: string | null
  language: string
  value: string
  readOnly: boolean
  disabled: boolean
  projectContextIndex: WorkbenchProjectContextIndex
  onChange: (content: string) => void
  onCursorPositionChange?: (position: {
    line: number
    column: number
    selection?: {
      startLine: number
      endLine: number
      startColumn: number
      endColumn: number
    }
  }) => void
  onOpenFind: () => void
  onOpenGoToLine: () => void
  onSave: () => void
}

const externalValueSync = Annotation.define<boolean>()
const INDENT_GUIDE_UNIT = 2
const MAX_INDENT_GUIDE_COLUMNS = 120

function clampPosition(position: number, docLength: number): number {
  return Math.min(Math.max(0, position), docLength)
}

function positionLineColumn(view: EditorView, pos: number): { line: number; column: number } {
  const line = view.state.doc.lineAt(pos)
  return { line: line.number, column: pos - line.from + 1 }
}

function emitCursorPosition(
  view: EditorView,
  callback: WorkbenchCodeMirrorEditorProps['onCursorPositionChange']
): void {
  const sel = view.state.selection.main
  const headInfo = positionLineColumn(view, sel.head)
  let selection:
    | {
        startLine: number
        endLine: number
        startColumn: number
        endColumn: number
      }
    | undefined
  if (!sel.empty) {
    const startPos = Math.min(sel.anchor, sel.head)
    const endPos = Math.max(sel.anchor, sel.head)
    const start = positionLineColumn(view, startPos)
    const end = positionLineColumn(view, endPos)
    selection = {
      startLine: start.line,
      endLine: end.line,
      startColumn: start.column,
      endColumn: end.column,
    }
  }

  callback?.({
    line: headInfo.line,
    column: headInfo.column,
    selection,
  })
}

function createWorkbenchCompletionSource({
  path,
  language,
  projectContextIndex,
}: {
  path: string | null
  language: string
  projectContextIndex: WorkbenchProjectContextIndex
}): CompletionSource {
  return (context: CompletionContext) => {
    const selection = context.state.selection.main

    return buildWorkbenchCodeMirrorCompletionResult({
      path,
      language,
      content: context.state.doc.toString(),
      selectionStart: selection.from,
      selectionEnd: selection.to,
      explicit: context.explicit,
      projectContextIndex,
    })
  }
}

function buildReadOnlyExtensions(readOnly: boolean, disabled: boolean): Extension {
  const editable = !readOnly && !disabled

  return [EditorState.readOnly.of(!editable), EditorView.editable.of(editable)]
}

function countIndentColumns(lineText: string, tabSize: number): number {
  let columns = 0

  for (const char of lineText) {
    if (char === ' ') {
      columns += 1
      continue
    }

    if (char === '\t') {
      columns += tabSize - (columns % tabSize)
      continue
    }

    break
  }

  return Math.floor(columns / INDENT_GUIDE_UNIT) * INDENT_GUIDE_UNIT
}

function buildIndentGuideDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const tabSize = view.state.tabSize
  const visitedLines = new Set<number>()

  for (const range of view.visibleRanges) {
    let line = view.state.doc.lineAt(range.from)

    while (line.from <= range.to) {
      if (!visitedLines.has(line.number)) {
        visitedLines.add(line.number)
        const indentColumns = countIndentColumns(line.text, tabSize)

        if (indentColumns > 0 && line.text.trim().length > 0) {
          builder.add(
            line.from,
            line.from,
            Decoration.line({
              class: 'cm-workbenchIndentGuide',
              attributes: {
                style: `--workbench-indent-guide-width: ${Math.min(
                  indentColumns,
                  MAX_INDENT_GUIDE_COLUMNS
                )}ch`,
              },
            })
          )
        }
      }

      if (line.to >= view.state.doc.length) {
        break
      }
      line = view.state.doc.line(line.number + 1)
    }
  }

  return builder.finish()
}

const workbenchIndentGuideExtension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = buildIndentGuideDecorations(view)
    }

    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildIndentGuideDecorations(update.view)
      }
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
  }
)

export const WorkbenchCodeMirrorEditor = forwardRef<
  WorkbenchCodeMirrorEditorHandle,
  WorkbenchCodeMirrorEditorProps
>(function WorkbenchCodeMirrorEditor(
  {
    path,
    language,
    value,
    readOnly,
    disabled,
    projectContextIndex,
    onChange,
    onCursorPositionChange,
    onOpenFind,
    onOpenGoToLine,
    onSave,
  },
  ref
): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const onCursorPositionChangeRef = useRef(onCursorPositionChange)
  const onOpenFindRef = useRef(onOpenFind)
  const onOpenGoToLineRef = useRef(onOpenGoToLine)
  const onSaveRef = useRef(onSave)
  const languageCompartment = useMemo(() => new Compartment(), [])
  const readOnlyCompartment = useMemo(() => new Compartment(), [])
  const completionCompartment = useMemo(() => new Compartment(), [])
  const languageSupport = useMemo(
    () => resolveWorkbenchCodeMirrorLanguage(path, language),
    [language, path]
  )
  const languageExtension = languageSupport.extension
  const completionSource = useMemo(
    () => createWorkbenchCompletionSource({ path, language, projectContextIndex }),
    [language, path, projectContextIndex]
  )

  onChangeRef.current = onChange
  onCursorPositionChangeRef.current = onCursorPositionChange
  onOpenFindRef.current = onOpenFind
  onOpenGoToLineRef.current = onOpenGoToLine
  onSaveRef.current = onSave

  useImperativeHandle(ref, () => ({
    focus: () => {
      viewRef.current?.focus()
    },
    moveToLine: (line, column = 1) => {
      const view = viewRef.current
      if (!view) {
        return
      }

      const targetLine = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines))
      const targetPosition = clampPosition(targetLine.from + Math.max(0, column - 1), targetLine.to)

      view.dispatch({
        selection: { anchor: targetPosition },
        effects: EditorView.scrollIntoView(targetPosition, { y: 'center', x: 'nearest' }),
      })
      view.focus()
      emitCursorPosition(view, onCursorPositionChangeRef.current)
    },
    openCompletion: () => {
      const view = viewRef.current
      if (!view) {
        return
      }

      view.focus()
      startCompletion(view)
    },
    selectRange: (from, to) => {
      const view = viewRef.current
      if (!view) {
        return
      }

      const start = clampPosition(from, view.state.doc.length)
      const end = clampPosition(to, view.state.doc.length)
      view.dispatch({
        selection: { anchor: start, head: end },
        effects: EditorView.scrollIntoView(start, { y: 'center', x: 'nearest' }),
      })
      view.focus()
      emitCursorPosition(view, onCursorPositionChangeRef.current)
    },
  }))

  useEffect(() => {
    const container = containerRef.current
    if (!container || viewRef.current) {
      return
    }

    const updateListener = EditorView.updateListener.of((update: ViewUpdate) => {
      if (update.docChanged) {
        const isExternalSync = update.transactions.some((transaction) =>
          transaction.annotation(externalValueSync)
        )
        if (!isExternalSync) {
          onChangeRef.current(update.state.doc.toString())
        }
      }

      if (update.selectionSet || update.docChanged) {
        emitCursorPosition(update.view, onCursorPositionChangeRef.current)
      }
    })

    const customKeymap = keymap.of([
      {
        key: 'Mod-s',
        preventDefault: true,
        run: () => {
          onSaveRef.current()
          return true
        },
      },
      {
        key: 'Mod-f',
        preventDefault: true,
        run: () => {
          onOpenFindRef.current()
          return true
        },
      },
      {
        key: 'Mod-g',
        preventDefault: true,
        run: () => {
          onOpenGoToLineRef.current()
          return true
        },
      },
      {
        key: 'Mod-l',
        preventDefault: true,
        run: () => {
          onOpenGoToLineRef.current()
          return true
        },
      },
      indentWithTab,
    ])

    const state = EditorState.create({
      doc: value,
      extensions: [
        customKeymap,
        basicSetup,
        indentUnit.of('  '),
        EditorState.tabSize.of(2),
        workbenchIndentGuideExtension,
        updateListener,
        languageCompartment.of(languageExtension),
        readOnlyCompartment.of(buildReadOnlyExtensions(readOnly, disabled)),
        completionCompartment.of(
          EditorState.languageData.of(() => [{ autocomplete: completionSource }])
        ),
      ],
    })
    const view = new EditorView({
      state,
      parent: container,
    })

    viewRef.current = view
    emitCursorPosition(view, onCursorPositionChangeRef.current)

    return () => {
      view.destroy()
      viewRef.current = null
    }
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) {
      return
    }

    const currentValue = view.state.doc.toString()
    if (currentValue === value) {
      return
    }

    view.dispatch({
      changes: { from: 0, to: currentValue.length, insert: value },
      annotations: externalValueSync.of(true),
    })
    emitCursorPosition(view, onCursorPositionChangeRef.current)
  }, [value])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: languageCompartment.reconfigure(languageExtension),
    })
  }, [languageCompartment, languageExtension])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: readOnlyCompartment.reconfigure(buildReadOnlyExtensions(readOnly, disabled)),
    })
  }, [disabled, readOnly, readOnlyCompartment])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: completionCompartment.reconfigure(
        EditorState.languageData.of(() => [{ autocomplete: completionSource }])
      ),
    })
  }, [completionCompartment, completionSource])

  return (
    <div
      ref={containerRef}
      className={styles.codeMirrorEditor}
      data-line-count={getWorkbenchEditorLineCount(value)}
      data-language-support={languageSupport.mode}
      data-language-plugin={languageSupport.plugin?.id}
    />
  )
})

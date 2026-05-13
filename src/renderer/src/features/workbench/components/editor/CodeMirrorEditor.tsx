import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react'
import { useLatest } from '@hooks/generic'
import {
  startCompletion,
  type CompletionContext,
  type CompletionSource,
  closeBrackets,
  autocompletion,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete'
import { indentWithTab, history, defaultKeymap, historyKeymap } from '@codemirror/commands'
import {
  foldGutter,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
  defaultHighlightStyle,
  bracketMatching,
  foldKeymap,
} from '@codemirror/language'
import { lintKeymap } from '@codemirror/lint'
import { Annotation, Compartment, EditorState, RangeSetBuilder } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import {
  Decoration,
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightActiveLine,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import { getWorkbenchEditorLineCount } from '@/features/workbench/models/editor/workbenchEditorModel'
import { buildWorkbenchCodeMirrorCompletionResult } from '@/features/workbench/models/editor/workbenchCodeMirrorCompletions'
import { resolveWorkbenchCodeMirrorLanguage } from '@/features/workbench/models/editor/workbenchCodeMirrorLanguage'
import { workbenchCodeMirrorRiderTheme } from '@/features/workbench/models/editor/workbenchCodeMirrorTheme'
import { buildWorkbenchIdeaIndentGuideColumns } from '@/features/workbench/models/editor/workbenchIndentGuides'
import {
  readDownloadedWorkbenchLanguagePluginIds,
  WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT,
  WORKBENCH_LANGUAGE_PLUGIN_STORAGE_KEY,
} from '@/features/workbench/models/editor/workbenchLanguagePluginInstallState'
import type { WorkbenchProjectContextIndex } from '@/features/workbench/models/project/workbenchProjectContextIndex'

export interface CodeMirrorEditorHandle {
  focus: () => void
  moveToLine: (line: number, column?: number) => void
  openCompletion: () => void
  selectRange: (from: number, to: number) => void
}

interface CodeMirrorEditorProps {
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
const INDENT_GUIDE_STROKE_PX = 0.75
const INDENT_GUIDE_COLOR = 'rgba(105, 118, 142, 0.26)'

/** Fold gutter markers (basicSetup uses thin glyphs; DOM markers survive theme overrides). */
const workbenchFoldGutter = foldGutter({
  markerDOM(open) {
    const span = document.createElement('span')
    span.textContent = open ? '▾' : '▸'
    span.style.cssText =
      'display:inline-flex;align-items:center;justify-content:center;width:100%;font-weight:800;font-size:16px;line-height:18px;color:#64748b'
    return span
  },
})

/** Mirrors `codemirror` basicSetup but swaps fold gutter + keeps ordering stable for extensions. */
const workbenchCodeMirrorBaseExtensions: Extension[] = [
  lineNumbers(),
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  history(),
  workbenchFoldGutter,
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  bracketMatching(),
  closeBrackets(),
  autocompletion(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  highlightSelectionMatches(),
  keymap.of([
    ...closeBracketsKeymap,
    ...defaultKeymap,
    ...searchKeymap,
    ...historyKeymap,
    ...foldKeymap,
    ...completionKeymap,
    ...lintKeymap,
  ]),
]

/** Overrides caret + fold gutter sizing after `drawSelection` defaults load. */
const workbenchEditorChromeTheme = EditorView.theme(
  {
    '.cm-cursor': {
      borderLeftWidth: '3px',
      borderLeftStyle: 'solid',
      borderLeftColor: '#111111',
    },
    '.cm-foldGutter .cm-gutterElement': {
      width: '18px',
      minWidth: '18px',
    },
  },
  { dark: false }
)

function clampPosition(position: number, docLength: number): number {
  return Math.min(Math.max(0, position), docLength)
}

function positionLineColumn(view: EditorView, pos: number): { line: number; column: number } {
  const line = view.state.doc.lineAt(pos)
  return { line: line.number, column: pos - line.from + 1 }
}

function emitCursorPosition(
  view: EditorView,
  callback: CodeMirrorEditorProps['onCursorPositionChange']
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

function buildIndentGuideBackgroundLayers(columns: number[]): string {
  const w = INDENT_GUIDE_STROKE_PX
  const color = INDENT_GUIDE_COLOR
  return columns
    .map(
      (col) =>
        `linear-gradient(to right, transparent calc(${col}ch - ${w}px), ${color} calc(${col}ch - ${w}px), ${color} ${col}ch, transparent ${col}ch)`
    )
    .join(', ')
}

function buildIndentGuideDecorationsForViewport(
  view: EditorView,
  columnsByLine: Map<number, number[]>
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()

  for (const range of view.visibleRanges) {
    let line = view.state.doc.lineAt(range.from)

    while (line.from <= range.to) {
      const cols = columnsByLine.get(line.number)
      if (cols && cols.length > 0) {
        builder.add(
          line.from,
          line.from,
          Decoration.line({
            class: 'cm-workbenchIndentGuide',
            attributes: {
              style: `background-image: ${buildIndentGuideBackgroundLayers(cols)}; background-size: 100% 100%; background-repeat: no-repeat;`,
            },
          })
        )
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
    columnsByLine = new Map<number, number[]>()

    constructor(view: EditorView) {
      this.columnsByLine = buildWorkbenchIdeaIndentGuideColumns(view.state.doc, view.state.tabSize)
      this.decorations = buildIndentGuideDecorationsForViewport(view, this.columnsByLine)
    }

    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged) {
        if (update.docChanged) {
          this.columnsByLine = buildWorkbenchIdeaIndentGuideColumns(
            update.view.state.doc,
            update.view.state.tabSize
          )
        }
        this.decorations = buildIndentGuideDecorationsForViewport(update.view, this.columnsByLine)
      }
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
  }
)

export const CodeMirrorEditor = forwardRef<CodeMirrorEditorHandle, CodeMirrorEditorProps>(
  function CodeMirrorEditor(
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
    const callbacksRef = useLatest({
      onChange,
      onCursorPositionChange,
      onOpenFind,
      onOpenGoToLine,
      onSave,
    })
    const languageCompartment = useMemo(() => new Compartment(), [])
    const readOnlyCompartment = useMemo(() => new Compartment(), [])
    const completionCompartment = useMemo(() => new Compartment(), [])
    const [downloadedLanguagePluginIds, setDownloadedLanguagePluginIds] = useState<Set<string>>(
      () => readDownloadedWorkbenchLanguagePluginIds()
    )
    const languageSupport = useMemo(
      () => resolveWorkbenchCodeMirrorLanguage(path, language, downloadedLanguagePluginIds),
      [downloadedLanguagePluginIds, language, path]
    )
    const languageExtension = languageSupport.extension
    const completionSource = useMemo(
      () => createWorkbenchCompletionSource({ path, language, projectContextIndex }),
      [language, path, projectContextIndex]
    )

    useEffect(() => {
      const refreshDownloadedLanguagePlugins = (): void => {
        setDownloadedLanguagePluginIds(readDownloadedWorkbenchLanguagePluginIds())
      }

      const handleInstallStateChanged = (): void => {
        refreshDownloadedLanguagePlugins()
      }

      const handleStorageChanged = (event: StorageEvent): void => {
        if (event.key === WORKBENCH_LANGUAGE_PLUGIN_STORAGE_KEY) {
          refreshDownloadedLanguagePlugins()
        }
      }

      window.addEventListener(
        WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT,
        handleInstallStateChanged
      )
      window.addEventListener('storage', handleStorageChanged)

      return () => {
        window.removeEventListener(
          WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT,
          handleInstallStateChanged
        )
        window.removeEventListener('storage', handleStorageChanged)
      }
    }, [])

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
        const targetPosition = clampPosition(
          targetLine.from + Math.max(0, column - 1),
          targetLine.to
        )

        view.dispatch({
          selection: { anchor: targetPosition },
          effects: EditorView.scrollIntoView(targetPosition, { y: 'center', x: 'nearest' }),
        })
        view.focus()
        emitCursorPosition(view, callbacksRef.current.onCursorPositionChange)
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
        emitCursorPosition(view, callbacksRef.current.onCursorPositionChange)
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
            callbacksRef.current.onChange(update.state.doc.toString())
          }
        }

        if (update.selectionSet || update.docChanged) {
          emitCursorPosition(update.view, callbacksRef.current.onCursorPositionChange)
        }
      })

      const customKeymap = keymap.of([
        {
          key: 'Mod-s',
          preventDefault: true,
          run: () => {
            callbacksRef.current.onSave()
            return true
          },
        },
        {
          key: 'Mod-f',
          preventDefault: true,
          run: () => {
            callbacksRef.current.onOpenFind()
            return true
          },
        },
        {
          key: 'Mod-g',
          preventDefault: true,
          run: () => {
            callbacksRef.current.onOpenGoToLine()
            return true
          },
        },
        {
          key: 'Mod-l',
          preventDefault: true,
          run: () => {
            callbacksRef.current.onOpenGoToLine()
            return true
          },
        },
        indentWithTab,
      ])

      const state = EditorState.create({
        doc: value,
        extensions: [
          customKeymap,
          ...workbenchCodeMirrorBaseExtensions,
          workbenchCodeMirrorRiderTheme,
          indentUnit.of('  '),
          EditorState.tabSize.of(2),
          workbenchIndentGuideExtension,
          updateListener,
          languageCompartment.of(languageExtension),
          readOnlyCompartment.of(buildReadOnlyExtensions(readOnly, disabled)),
          completionCompartment.of(
            EditorState.languageData.of(() => [{ autocomplete: completionSource }])
          ),
          workbenchEditorChromeTheme,
        ],
      })
      const view = new EditorView({
        state,
        parent: container,
      })

      viewRef.current = view
      emitCursorPosition(view, callbacksRef.current.onCursorPositionChange)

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
      emitCursorPosition(view, callbacksRef.current.onCursorPositionChange)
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
  }
)

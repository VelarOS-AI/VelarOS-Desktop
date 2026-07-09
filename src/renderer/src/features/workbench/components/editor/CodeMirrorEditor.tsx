import {
  forwardRef,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  type CompletionContext,
  type CompletionSource,
  startCompletion,
} from '@codemirror/autocomplete'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentLess,
  indentMore,
  indentWithTab,
  toggleComment,
} from '@codemirror/commands'
import {
  bracketMatching,
  foldEffect,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
} from '@codemirror/language'
import { type Diagnostic, forceLinting, linter, lintKeymap } from '@codemirror/lint'
import { searchKeymap, selectNextOccurrence } from '@codemirror/search'
import type { Extension } from '@codemirror/state'
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  RangeSetBuilder,
} from '@codemirror/state'
import {
  crosshairCursor,
  Decoration,
  type DecorationSet,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  type MouseSelectionStyle,
  rectangularSelection,
  tooltips,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view'

import type { WorkbenchLanguageServiceFileEdit } from '@velaros/core/types'

import { useLatest, useTimerScope } from '@hooks/generic'
import { useBlockWheelScroll } from '@hooks/ui/useBlockWheelScroll'
import { useDismissOnWindowInteract } from '@hooks/ui/useDismissOnWindowInteract'
import { FileGitHistoryPanel } from '@/features/workbench/components/editor/FileGitHistoryPanel'
import { FileLocalHistoryPanel } from '@/features/workbench/components/editor/FileLocalHistoryPanel'
import { useWorkbenchAiCompletionEnabled } from '@/features/workbench/hooks/useWorkbenchPreferences'
import { writeWorkbenchChatDraftHandoff } from '@/features/workbench/models/actions/workbenchChatDraftHandoff'
import { buildWorkbenchCommentHandoffPrompt } from '@/features/workbench/models/actions/workbenchCommentHandoff'
import type { PackageManagerCommand } from '@/features/workbench/models/commands/workbenchPackageScriptCommand'
import { getWorkbenchCodeMirrorAutocompleteTheme } from '@/features/workbench/models/editor/workbenchCodeMirrorAutocompleteTheme'
import {
  workbenchCompletionAddToOptions,
  workbenchCompletionOptionClass,
} from '@/features/workbench/models/editor/workbenchCodeMirrorCompletionPresentation'
import { buildWorkbenchCodeMirrorCompletionResult } from '@/features/workbench/models/editor/workbenchCodeMirrorCompletions'
import {
  setWorkbenchDefinitionHoverRange,
  workbenchDefinitionHoverExtension,
  type WorkbenchDefinitionHoverRange,
} from '@/features/workbench/models/editor/workbenchCodeMirrorDefinitionHover'
import {
  createWorkbenchDiagnosticForegroundExtension,
  mapWorkbenchDiagnosticToCodeMirror,
} from '@/features/workbench/models/editor/workbenchCodeMirrorDiagnostics'
import { buildWorkbenchExternalValueSyncTransaction } from '@/features/workbench/models/editor/workbenchCodeMirrorExternalSync'
import {
  workbenchInlineCompletionExtension,
  type WorkbenchInlineCompletionRuntime,
} from '@/features/workbench/models/editor/workbenchCodeMirrorInlineCompletion'
import {
  getLoadedWorkbenchLanguagePluginExtension,
  loadWorkbenchLanguagePluginExtension,
  resolveWorkbenchCodeMirrorLanguage,
} from '@/features/workbench/models/editor/workbenchCodeMirrorLanguage'
import {
  buildWorkbenchEditorHoverDom,
  collectDiagnosticsAtPosition,
  createWorkbenchLanguageServiceHoverTooltip,
  createWorkbenchSignatureHelpExtension,
  findWorkbenchLanguageServiceReferences,
} from '@/features/workbench/models/editor/workbenchCodeMirrorLanguageFeatures'
import {
  applyWorkbenchLanguageServiceEditsToContent,
  buildWorkbenchLanguageServiceRequestBase,
  languageServiceRangeToOffsets,
  mergeWorkbenchLanguageServiceCompletions,
  usesWorkbenchBuiltinLanguageService,
  usesWorkbenchHtmlLanguageService,
  usesWorkbenchTypeScriptLanguageService,
} from '@/features/workbench/models/editor/workbenchCodeMirrorLanguageService'
import { workbenchLineNumbersExtension } from '@/features/workbench/models/editor/workbenchCodeMirrorLineNumberSelection'
import {
  getWorkbenchCodeMirrorTheme,
  workbenchCodeMirrorLintTheme,
} from '@/features/workbench/models/editor/workbenchCodeMirrorTheme'
import { createWorkbenchTokenOccurrenceHighlightExtension } from '@/features/workbench/models/editor/workbenchCodeMirrorTokenOccurrenceHighlight'
import { getWorkbenchEditorLineCount } from '@/features/workbench/models/editor/workbenchEditorModel'
import { buildWorkbenchIdeaIndentGuideColumns } from '@/features/workbench/models/editor/workbenchIndentGuides'
import {
  readDownloadedWorkbenchLanguagePluginIds,
  WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT,
} from '@/features/workbench/models/editor/workbenchLanguagePluginInstallState'
import {
  getWorkbenchInlineCompletion,
  getWorkbenchLanguageServiceCompletions,
  getWorkbenchLanguageServiceDefinition,
  getWorkbenchLanguageServiceDiagnostics,
  getWorkbenchLanguageServiceFormat,
  getWorkbenchLanguageServiceRename,
} from '@/features/workbench/models/editor/workbenchLanguageServiceIpc'
import { createWorkbenchPackageScriptRunGutterExtension } from '@/features/workbench/models/editor/workbenchPackageScriptRunGutter'
import type { WorkbenchProjectContextIndex } from '@/features/workbench/models/project/workbenchProjectContextIndex'
import type { WorkbenchThemeId } from '@/features/workbench/models/settings/workbenchPreferences'
import type { WorkbenchOpenEditorTab } from '@/features/workbench/types/workbenchTypes'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface CodeMirrorEditorHandle {
  focus: () => void
  moveToLine: (line: number, column?: number) => void
  openCompletion: () => void
  selectRange: (from: number, to: number) => void
}

interface CodeMirrorEditorProps {
  projectRoot: string
  sessionId?: string
  path: Nullable<string>
  language: string
  value: string
  readOnly: boolean
  disabled: boolean
  projectContextIndex: WorkbenchProjectContextIndex
  openTabs?: WorkbenchOpenEditorTab[]
  packageManager?: PackageManagerCommand
  workbenchTheme: WorkbenchThemeId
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
  onGoToDefinition: (path: string, line: number, column?: number) => void
  onApplyLanguageServiceFileChanges?: (changes: WorkbenchLanguageServiceFileEdit[]) => void
  onRunPackageScript?: (command: string) => void
  onSave: () => void
}

type GetWorkbenchOpenTabs = () => readonly WorkbenchOpenEditorTab[]
type GetWorkbenchProjectContextIndex = () => WorkbenchProjectContextIndex

const externalValueSync = Annotation.define<boolean>()
const log = Log.tag('codemirror-editor')
const INDENT_GUIDE_STROKE_PX = 0.75
const INDENT_GUIDE_COLOR = 'rgba(105, 118, 142, 0.26)'
const IDENTIFIER_PATTERN = /[A-Za-z_$][\w$]*/g
const WorkbenchHasMultilineTextSelectionClass = 'cm-workbenchHasMultilineTextSelection'

interface WorkbenchIdentifierRange {
  text: string
  from: number
  to: number
}

interface EditorContextMenuState {
  x: number
  y: number
  word: Nullable<WorkbenchIdentifierRange>
  canGoToDefinition: boolean
}

/** 折叠栏标记使用 DOM 节点，避免默认细字形被主题覆盖后难以辨认。 */
const workbenchFoldGutter = foldGutter({
  markerDOM(open) {
    const span = document.createElement('span')
    span.textContent = open ? '▾' : '▸'
    span.style.cssText =
      'display:inline-flex;align-items:center;justify-content:center;width:100%;font-weight:800;font-size:13px;line-height:18px;color:#64748b'
    return span
  },
})

const workbenchTripleClickLineSelectionExtension = EditorView.mouseSelectionStyle.of(
  (view, event): Nullable<MouseSelectionStyle> => {
    if (event.button !== 0 || event.detail < 3) return null
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null
    if (!(event.target instanceof Node) || !view.contentDOM.contains(event.target)) return null

    return {
      get(currentEvent) {
        const position =
          view.posAtCoords({ x: currentEvent.clientX, y: currentEvent.clientY }) ??
          view.state.selection.main.head
        const line = view.state.doc.lineAt(position)
        return EditorSelection.create([EditorSelection.range(line.from, line.to)])
      },
      update() {
        return false
      },
    }
  }
)

/** 对齐基础编辑器配置，同时替换折叠栏并保持扩展顺序稳定。 */
const workbenchCodeMirrorBaseExtensions: Extension[] = [
  workbenchLineNumbersExtension,
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  history(),
  workbenchFoldGutter,
  workbenchTripleClickLineSelectionExtension,
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  bracketMatching(),
  closeBrackets(),
  autocompletion({
    activateOnTyping: true,
    activateOnTypingDelay: 200,
    maxRenderedOptions: 24,
    icons: true,
    defaultKeymap: true,
    selectOnOpen: true,
    optionClass: workbenchCompletionOptionClass,
    addToOptions: workbenchCompletionAddToOptions,
  }),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  workbenchDefinitionHoverExtension,
  keymap.of([
    ...closeBracketsKeymap,
    ...defaultKeymap,
    ...searchKeymap,
    ...historyKeymap,
    ...foldKeymap,
    ...lintKeymap,
  ]),
]

/** 覆盖光标和折叠栏尺寸。 */
const workbenchEditorChromeTheme = EditorView.theme(
  {
    '.cm-cursor': {
      borderLeftWidth: '3px',
      borderLeftStyle: 'solid',
      borderLeftColor: 'var(--workbench-editor-caret)',
    },
    '.cm-foldGutter .cm-gutterElement': {
      width: '14px',
      minWidth: '14px',
    },
    '.cm-tooltip': {
      backgroundColor: 'var(--workbench-editor-tooltip-bg, #ffffff)',
      border: '1px solid var(--workbench-editor-gutter-border, #d0d7e2)',
      borderRadius: '8px',
      boxShadow: '0 12px 28px rgba(15, 23, 42, 0.14)',
      overflow: 'hidden',
    },
    '.cm-tooltip-hover, .cm-tooltip.cm-tooltip-hover': {
      maxHeight: 'min(420px, 50vh)',
      backgroundColor: 'var(--workbench-editor-tooltip-bg, #ffffff)',
    },
  },
  { dark: false }
)

function clampPosition(position: number, docLength: number): number {
  return Math.min(Math.max(0, position), docLength)
}

function positionLineColumnFromState(
  state: EditorState,
  pos: number
): { line: number; column: number; offset: number } {
  const offset = clampPosition(pos, state.doc.length)
  const line = state.doc.lineAt(offset)
  return { line: line.number, column: offset - line.from + 1, offset }
}

function positionLineColumn(view: EditorView, pos: number): { line: number; column: number } {
  return positionLineColumnFromState(view.state, pos)
}

function preserveExternalValueSyncSelection(
  view: EditorView,
  nextDocLength: number
): EditorSelection {
  const selection = view.state.selection.main

  return EditorSelection.create([
    EditorSelection.range(
      clampPosition(selection.anchor, nextDocLength),
      clampPosition(selection.head, nextDocLength)
    ),
  ])
}

function offsetFromLineColumnState(state: EditorState, lineNumber: number, column: number): number {
  const line = state.doc.line(Math.min(Math.max(1, lineNumber), state.doc.lines))
  return clampPosition(line.from + Math.max(0, column - 1), line.to)
}

function languageServiceEditToCodeMirrorChange(
  state: EditorState,
  edit: {
    range: {
      startLine: number
      startColumn: number
      endLine: number
      endColumn: number
    }
    newText: string
  }
): { from: number; to: number; insert: string } {
  return {
    from: offsetFromLineColumnState(state, edit.range.startLine, edit.range.startColumn),
    to: offsetFromLineColumnState(state, edit.range.endLine, edit.range.endColumn),
    insert: edit.newText,
  }
}

function getIdentifierAt(state: EditorState, position: number): Nullable<WorkbenchIdentifierRange> {
  const content = state.doc.toString()
  const target = clampPosition(position, content.length)

  for (const match of content.matchAll(IDENTIFIER_PATTERN)) {
    const from = match.index ?? 0
    const to = from + match[0].length
    if (target >= from && target <= to) return { text: match[0], from, to }
  }

  return null
}

function findWorkbenchDefinitionTarget({
  word,
  path,
  projectContextIndex,
}: {
  word: string
  path: Nullable<string>
  projectContextIndex: WorkbenchProjectContextIndex
}): Nullable<{ path: string; line: number; column: number }> {
  const candidates = projectContextIndex.symbols.filter((symbol) => symbol.label === word)
  const target = toNullable(
    candidates.find((symbol) => symbol.kind === 'declaration' && symbol.path === path) ??
      candidates.find((symbol) => symbol.kind === 'declaration' && symbol.path !== path) ??
      candidates.find((symbol) => symbol.path === path) ??
      candidates.find((symbol) => symbol.path !== path)
  )

  if (!target) return null

  return {
    path: target.path,
    line: target.line ?? 1,
    column: target.column ?? 1,
  }
}

function buildIdentifierRenameChanges(
  content: string,
  currentName: string,
  nextName: string
): Array<{ from: number; to: number; insert: string }> {
  const changes: Array<{ from: number; to: number; insert: string }> = []

  for (const match of content.matchAll(IDENTIFIER_PATTERN)) {
    if (match[0] !== currentName) {
      continue
    }

    const from = match.index ?? 0
    changes.push({
      from,
      to: from + currentName.length,
      insert: nextName,
    })
  }

  return changes
}

function findImportFoldRange(state: EditorState): Nullable<{ from: number; to: number }> {
  let firstImportLine: Nullable<number> = null
  let lastImportLine: Nullable<number> = null
  let lineNumber = 1

  while (lineNumber <= state.doc.lines) {
    const line = state.doc.line(lineNumber)
    const trimmed = line.text.trim()

    if (!trimmed) {
      lineNumber += 1
      continue
    }

    if (!trimmed.startsWith('import ')) {
      break
    }

    firstImportLine ??= lineNumber
    lastImportLine = lineNumber
    lineNumber += 1
  }

  if (
    !isPresent(firstImportLine) ||
    !isPresent(lastImportLine) ||
    lastImportLine <= firstImportLine
  )
    return null

  const firstLine = state.doc.line(firstImportLine)
  const lastLine = state.doc.line(lastImportLine)

  return { from: firstLine.to, to: lastLine.to }
}

function foldImportBlock(view: EditorView): boolean {
  const range = findImportFoldRange(view.state)
  if (!range || range.to <= range.from) return false

  view.dispatch({ effects: foldEffect.of(range) })
  return true
}

function buildIdentifierSelectionRanges(
  content: string,
  identifier: string
): Array<ReturnType<typeof EditorSelection.range>> {
  const ranges: Array<ReturnType<typeof EditorSelection.range>> = []

  for (const match of content.matchAll(IDENTIFIER_PATTERN)) {
    if (match[0] !== identifier) {
      continue
    }

    const from = match.index ?? 0
    ranges.push(EditorSelection.range(from, from + identifier.length))
  }

  return ranges
}

function isWorkbenchMultilineTextSelection(view: EditorView): boolean {
  return view.state.selection.ranges.some((range) => {
    if (range.empty) return false

    const fromLine = view.state.doc.lineAt(range.from)
    const toLine = view.state.doc.lineAt(range.to)
    return fromLine.number !== toLine.number
  })
}

function syncWorkbenchSelectionState(view: EditorView): void {
  view.dom.classList.toggle(
    WorkbenchHasMultilineTextSelectionClass,
    isWorkbenchMultilineTextSelection(view)
  )
}

function emitCursorPosition(
  view: EditorView,
  callback: CodeMirrorEditorProps['onCursorPositionChange']
): void {
  const sel = view.state.selection.main
  const headInfo = positionLineColumn(view, sel.head)
  let selection: LooseOptional<{
    startLine: number
    endLine: number
    startColumn: number
    endColumn: number
  }>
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
    selection: selection || undefined,
  })
}

function createWorkbenchCompletionSource({
  projectRoot,
  path,
  language,
  getOpenTabs,
  getProjectContextIndex,
}: {
  projectRoot: string
  path: Nullable<string>
  language: string
  getOpenTabs: GetWorkbenchOpenTabs
  getProjectContextIndex: GetWorkbenchProjectContextIndex
}): CompletionSource {
  let requestGeneration = 0

  return async (context: CompletionContext) => {
    const selection = context.state.selection.main
    const content = context.state.doc.toString()
    const localResult = buildWorkbenchCodeMirrorCompletionResult({
      path,
      language,
      content,
      selectionStart: selection.from,
      selectionEnd: selection.to,
      explicit: context.explicit,
      projectContextIndex: getProjectContextIndex(),
    })

    if (!path || !usesWorkbenchBuiltinLanguageService(path)) return localResult || null

    const before =
      context.matchBefore(/<[\w-]*|[A-Za-z_$][\w$./@-]*/) ??
      context.matchBefore(/[A-Za-z_$][\w$./@-]*/)
    const prefix = before?.text ?? ''
    const triggerIndex = (before?.from ?? selection.head) - 1
    const triggerChar = triggerIndex >= 0 ? content[triggerIndex] : ''
    const shouldQueryLanguageService =
      context.explicit || ['.', '@', '/', '<'].includes(triggerChar) || prefix.length >= 1

    if (!shouldQueryLanguageService || context.aborted) return localResult || null

    const generation = ++requestGeneration
    const lspResult = await getWorkbenchLanguageServiceCompletions({
      ...buildWorkbenchLanguageServiceRequestBase({
        projectRoot,
        path,
        language,
        content,
        openTabs: getOpenTabs(),
      }),
      position: positionLineColumnFromState(context.state, selection.head),
    })
    if (generation !== requestGeneration) return null
    if (!lspResult.ok || lspResult.data.items.isEmpty) return localResult || null

    const from = localResult?.from ?? before?.from ?? selection.head
    const to = localResult?.to ?? selection.head
    const suppressLocalOptions = path ? usesWorkbenchHtmlLanguageService(path) : false
    const localOptions = suppressLocalOptions
      ? []
      : ((localResult?.options ?? []) as Array<{
          label: string
          apply?: string
          type?: string
          detail?: string
          boost?: number
        }>)

    return {
      from,
      to,
      validFor: /^[\w$.<>\-:]*$/,
      options: mergeWorkbenchLanguageServiceCompletions({
        path,
        localOptions,
        items: lspResult.data.items,
        from,
        to,
      }),
    }
  }
}

function createWorkbenchLanguageServiceLinter({
  projectRoot,
  path,
  language,
  getOpenTabs,
  getActivePath,
}: {
  projectRoot: string
  path: Nullable<string>
  language: string
  getOpenTabs: GetWorkbenchOpenTabs
  getActivePath: () => Nullable<string>
}) {
  let requestGeneration = 0

  return linter(
    async (view): Promise<Diagnostic[]> => {
      if (!path || !usesWorkbenchBuiltinLanguageService(path)) return []
      // 切换文件时旧 linter 仍可能被 forceLinting 触发一次；此时激活的已是别的文件，
      // 别把旧文件的诊断打到刚换入的文档上（否则会短暂爆红后又消失）。
      if (getActivePath() !== path) return []

      const generation = ++requestGeneration
      const result = await getWorkbenchLanguageServiceDiagnostics({
        ...buildWorkbenchLanguageServiceRequestBase({
          projectRoot,
          path,
          language,
          content: view.state.doc.toString(),
          openTabs: getOpenTabs(),
        }),
      })
      // 请求返回时若已切走当前文件，同样丢弃结果。
      if (generation !== requestGeneration || !result.ok || getActivePath() !== path) return []

      const languageServiceDiagnostics = result.data.diagnostics.filter(
        (diagnostic) => diagnostic.path === path
      )

      return languageServiceDiagnostics
        .map((diagnostic) => mapWorkbenchDiagnosticToCodeMirror(view.state, diagnostic))
        .filter((diagnostic): diagnostic is Diagnostic => isPresent(diagnostic))
    },
    { delay: 500 }
  )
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

    public update(update: ViewUpdate): void {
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

const WorkbenchTypeScriptEditorExtensions = new Set(['ts', 'tsx', 'mts', 'cts'])
const WorkbenchRunnableEditorExtensions = new Set([
  'ts',
  'tsx',
  'mts',
  'cts',
  'js',
  'jsx',
  'mjs',
  'cjs',
])

function editorPathExtension(path: Nullable<string>): string {
  if (!path) return ''
  const index = path.lastIndexOf('.')
  return index === -1 ? '' : path.slice(index + 1).toLowerCase()
}

function isTypeScriptEditorPath(path: Nullable<string>): boolean {
  return WorkbenchTypeScriptEditorExtensions.has(editorPathExtension(path))
}

function isRunnableEditorPath(path: Nullable<string>): boolean {
  return WorkbenchRunnableEditorExtensions.has(editorPathExtension(path))
}

/** 「运行」：TypeScript 走 tsx，其余按 Node 直接执行并把结果输出到控制台。 */
function buildWorkbenchRunFileCommand(path: string): string {
  return isTypeScriptEditorPath(path) ? `npx tsx "${path}"` : `node "${path}"`
}

/** 「编译」：把 TypeScript 就地编译成同目录下的 .js。 */
function buildWorkbenchCompileFileCommand(path: string): string {
  return `npx tsc "${path}" --target es2022 --module esnext`
}

/** 重命名符号时的内嵌输入浮层（替代 Electron 不支持的 window.prompt）。 */
function RenameInputPopup({
  initial,
  left,
  top,
  onSubmit,
  onCancel,
}: {
  initial: string
  left: number
  top: number
  onSubmit: (value: string) => void
  onCancel: () => void
}): ReactElement {
  const [value, setValue] = useState(initial)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  return (
    <div className={styles.editorRenamePopup} style={{ left, top }}>
      <input
        ref={inputRef}
        className={styles.editorRenameInput}
        value={value}
        spellCheck={false}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            onSubmit(value)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
          }
        }}
        onBlur={onCancel}
      />
    </div>
  )
}

export const CodeMirrorEditor = forwardRef<CodeMirrorEditorHandle, CodeMirrorEditorProps>(
  function CodeMirrorEditor(
    {
      projectRoot,
      sessionId,
      path,
      language,
      value,
      readOnly,
      disabled,
      projectContextIndex,
      openTabs = [],
      packageManager = 'npm',
      workbenchTheme,
      onChange,
      onCursorPositionChange,
      onOpenFind,
      onOpenGoToLine,
      onGoToDefinition,
      onApplyLanguageServiceFileChanges,
      onRunPackageScript,
      onSave,
    },
    ref
  ): ReactElement {
    const { t, locale } = useI18n()
    const containerRef = useRef<HTMLDivElement>(null)
    const contextMenuRef = useRef<HTMLDivElement>(null)
    const viewRef = useRef<EditorView>(null)
    const autoFoldedPathRef = useRef<string>(null)
    const timers = useTimerScope('CodeMirrorEditor')
    const pathRef = useLatest(path)
    const openTabsLatest = useLatest(openTabs)
    const projectContextIndexRef = useLatest(projectContextIndex)
    const callbacksRef = useLatest({
      onChange,
      onCursorPositionChange,
      onOpenFind,
      onOpenGoToLine,
      onGoToDefinition,
      onApplyLanguageServiceFileChanges,
      onRunPackageScript,
      onSave,
    })
    const languageCompartment = useMemo(() => new Compartment(), [])
    const readOnlyCompartment = useMemo(() => new Compartment(), [])
    const completionCompartment = useMemo(() => new Compartment(), [])
    const lintCompartment = useMemo(() => new Compartment(), [])
    const packageScriptRunCompartment = useMemo(() => new Compartment(), [])
    const autocompleteThemeCompartment = useMemo(() => new Compartment(), [])
    const languageServiceCompartment = useMemo(() => new Compartment(), [])
    const syntaxThemeCompartment = useMemo(() => new Compartment(), [])
    const [downloadedLanguagePluginIds, setDownloadedLanguagePluginIds] = useState<Set<string>>(
      () => readDownloadedWorkbenchLanguagePluginIds()
    )
    // 语法 chunk 异步加载完成后自增，驱动 languageSupport 重算拿到已缓存的扩展。
    const [languagePluginLoadNonce, setLanguagePluginLoadNonce] = useState(0)
    const languageSupport = useMemo(
      () => resolveWorkbenchCodeMirrorLanguage(path, language, downloadedLanguagePluginIds),
      // languagePluginLoadNonce 参与依赖：语法懒加载完成后重算以命中缓存扩展。
      [downloadedLanguagePluginIds, language, path, languagePluginLoadNonce]
    )
    const languageSupportRef = useLatest(languageSupport)
    const languageExtension = languageSupport.extension

    const projectRootRef = useLatest(projectRoot)
    const aiCompletionEnabled = useWorkbenchAiCompletionEnabled()
    // 只读/禁用/关开关时都不请求内联补全；ViewPlugin 每次调用时实时读取。
    const inlineCompletionEnabledRef = useLatest(aiCompletionEnabled && !readOnly && !disabled)
    const inlineCompletionRuntime = useMemo<WorkbenchInlineCompletionRuntime>(
      () => ({
        isEnabled: () => inlineCompletionEnabledRef.current,
        request: async ({ prefix, suffix }) => {
          const result = await getWorkbenchInlineCompletion({
            projectRoot: projectRootRef.current,
            path: pathRef.current,
            language: languageSupportRef.current.languageId || 'plaintext',
            prefix,
            suffix,
          })
          return result.ok ? result.data.completion || null : null
        },
      }),
      [inlineCompletionEnabledRef, languageSupportRef, pathRef, projectRootRef]
    )
    const completionSource = useMemo(
      () =>
        createWorkbenchCompletionSource({
          projectRoot,
          path,
          language,
          getOpenTabs: () => openTabsLatest.current,
          getProjectContextIndex: () => projectContextIndexRef.current,
        }),
      [language, openTabsLatest, path, projectContextIndexRef, projectRoot]
    )
    const languageServiceLinter = useMemo(
      () =>
        createWorkbenchLanguageServiceLinter({
          projectRoot,
          path,
          language,
          getOpenTabs: () => openTabsLatest.current,
          getActivePath: () => pathRef.current,
        }),
      [language, openTabsLatest, path, pathRef, projectRoot]
    )
    const packageScriptRunExtension = useMemo(
      () =>
        createWorkbenchPackageScriptRunGutterExtension({
          content: value,
          disabled: disabled || !callbacksRef.current.onRunPackageScript,
          onRunScript: (command) => callbacksRef.current.onRunPackageScript?.(command),
          packageManager,
          path: onRunPackageScript ? path : null,
        }),
      [disabled, onRunPackageScript, packageManager, path, value]
    )
    const diagnosticForegroundExtension = useMemo(
      () => createWorkbenchDiagnosticForegroundExtension(),
      []
    )
    const autocompleteTheme = useMemo(
      () => getWorkbenchCodeMirrorAutocompleteTheme(workbenchTheme),
      [workbenchTheme]
    )
    const [contextMenu, setContextMenu] = useState<Nullable<EditorContextMenuState>>(null)
    const [isGitHistoryOpen, setIsGitHistoryOpen] = useState(false)
    const [isLocalHistoryOpen, setIsLocalHistoryOpen] = useState(false)
    const [renamePopup, setRenamePopup] = useState<
      Nullable<{ identifier: WorkbenchIdentifierRange; left: number; top: number }>
    >(null)

    const openGitHistory = (): void => {
      setContextMenu(null)
      setIsGitHistoryOpen(true)
    }

    const openLocalHistory = (): void => {
      setContextMenu(null)
      setIsLocalHistoryOpen(true)
    }

    const restoreLocalHistorySnapshot = (content: string): void => {
      const view = viewRef.current
      if (!view || view.state.facet(EditorState.readOnly)) return

      setIsLocalHistoryOpen(false)
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: content },
      })
      view.focus()
    }

    const getDefinitionTarget = (
      word: Nullable<WorkbenchIdentifierRange>
    ): Nullable<{ path: string; line: number; column: number }> => {
      if (!word) return null

      return findWorkbenchDefinitionTarget({
        word: word.text,
        path: pathRef.current,
        projectContextIndex: projectContextIndexRef.current,
      })
    }

    const getCurrentIdentifier = (): Nullable<WorkbenchIdentifierRange> => {
      const view = viewRef.current
      if (!view) return null

      return getIdentifierAt(view.state, view.state.selection.main.head)
    }

    const languageServiceExtensions = useMemo(() => {
      const languageServiceContext = {
        projectRoot,
        path,
        language,
        getOpenTabs: () => openTabsLatest.current,
      }

      return [
        createWorkbenchLanguageServiceHoverTooltip(languageServiceContext, (view, position) => {
          const diagnosticRange = collectDiagnosticsAtPosition(view, position)
          const word = getIdentifierAt(view.state, position)
          const target = getDefinitionTarget(word)
          if (!diagnosticRange && (!word || !target)) return null

          return {
            pos: diagnosticRange?.from ?? word!.from,
            end: diagnosticRange?.to ?? word!.to,
            above: true,
            create: () => ({
              dom: buildWorkbenchEditorHoverDom({
                diagnostics: diagnosticRange?.diagnostics,
                symbolFallback:
                  word && target
                    ? {
                        word: word.text,
                        path: target.path,
                        line: target.line,
                        column: target.column,
                      }
                    : null,
              }),
            }),
          }
        }),
        createWorkbenchTokenOccurrenceHighlightExtension(),
        createWorkbenchSignatureHelpExtension(languageServiceContext),
      ]
    }, [language, openTabsLatest, path, projectRoot])

    const runCurrentFile = (): void => {
      const currentPath = pathRef.current
      const runScript = callbacksRef.current.onRunPackageScript
      if (!currentPath || !runScript) return

      setContextMenu(null)
      runScript(buildWorkbenchRunFileCommand(currentPath))
    }

    const compileCurrentFile = (): void => {
      const currentPath = pathRef.current
      const runScript = callbacksRef.current.onRunPackageScript
      if (!currentPath || !runScript || !isTypeScriptEditorPath(currentPath)) return

      setContextMenu(null)
      runScript(buildWorkbenchCompileFileCommand(currentPath))
    }

    const commentToChat = (): void => {
      const view = viewRef.current
      const currentPath = pathRef.current
      if (!view || !currentPath) return

      const selection = view.state.selection.main
      const doc = view.state.doc
      const fromLine = doc.lineAt(selection.from)
      const toLine = doc.lineAt(selection.to)
      const snippet =
        selection.from === selection.to
          ? fromLine.text
          : view.state.sliceDoc(selection.from, selection.to)
      const location =
        fromLine.number === toLine.number
          ? `${currentPath}:${fromLine.number}`
          : `${currentPath}:${fromLine.number}-${toLine.number}`

      writeWorkbenchChatDraftHandoff(
        buildWorkbenchCommentHandoffPrompt({
          locale,
          location,
          snippet,
          language: languageSupportRef.current.languageId || 'text',
        }),
        null,
        { projectRoot }
      )
      setContextMenu(null)
      view.focus()
    }

    const goToDefinitionForWord = async (
      word: Nullable<WorkbenchIdentifierRange>
    ): Promise<void> => {
      const view = viewRef.current
      const identifier = word ?? getCurrentIdentifier()

      if (view && pathRef.current && identifier) {
        try {
          const result = await getWorkbenchLanguageServiceDefinition({
            ...buildWorkbenchLanguageServiceRequestBase({
              projectRoot,
              path: pathRef.current,
              language,
              content: view.state.doc.toString(),
              openTabs: openTabsLatest.current,
            }),
            position: positionLineColumnFromState(view.state, identifier.from),
          })
          const location = result.ok ? result.data.locations[0] : null
          if (location) {
            setContextMenu(null)
            callbacksRef.current.onGoToDefinition(location.path, location.line, location.column)
            return
          }
        } catch (error) {
          log.debug('查询语言服务定义失败，回退到索引', {
            projectRoot,
            path: pathRef.current,
            language,
            error,
          })
          // Fall back to the lightweight project index below.
        }
      }

      const target = getDefinitionTarget(identifier)
      if (!target) return

      setContextMenu(null)
      callbacksRef.current.onGoToDefinition(target.path, target.line, target.column)
    }

    const renameIdentifier = (word: Nullable<WorkbenchIdentifierRange>): void => {
      const view = viewRef.current
      const identifier = word ?? getCurrentIdentifier()
      if (!view || !identifier || view.state.facet(EditorState.readOnly)) return

      // Electron 禁用了 window.prompt，改用内嵌输入浮层收集新名字。
      setContextMenu(null)
      const coords = view.coordsAtPos(identifier.from)
      setRenamePopup({
        identifier,
        left: coords?.left ?? 120,
        top: (coords?.bottom ?? 120) + 4,
      })
    }

    const commitRename = async (
      identifier: WorkbenchIdentifierRange,
      rawName: string
    ): Promise<void> => {
      const view = viewRef.current
      setRenamePopup(null)
      if (!view || view.state.facet(EditorState.readOnly)) return

      const nextName = rawName.trim()
      if (!nextName || nextName === identifier.text || !/^[A-Za-z_$][\w$]*$/.test(nextName)) return

      if (pathRef.current) {
        try {
          const result = await getWorkbenchLanguageServiceRename({
            ...buildWorkbenchLanguageServiceRequestBase({
              projectRoot,
              path: pathRef.current,
              language,
              content: view.state.doc.toString(),
              openTabs: openTabsLatest.current,
            }),
            position: positionLineColumnFromState(view.state, identifier.from),
            newName: nextName,
          })
          if (result.ok && !result.data.changes.isEmpty) {
            const currentFileChange = pathRef.current
              ? result.data.changes.find((change) => change.path === pathRef.current)
              : null
            const currentFileEdits = currentFileChange?.edits ?? []
            const otherFileChanges = result.data.changes.filter(
              (change) => change.path !== pathRef.current && !change.edits.isEmpty
            )

            if (!otherFileChanges.isEmpty) {
              callbacksRef.current.onApplyLanguageServiceFileChanges?.(otherFileChanges)
            }

            if (!currentFileEdits.isEmpty) {
              const changes = currentFileEdits
                .map((edit) => languageServiceEditToCodeMirrorChange(view.state, edit))
                .sort((a, b) => b.from - a.from)
              setContextMenu(null)
              view.dispatch({
                changes,
                selection: { anchor: identifier.from + nextName.length },
              })
              view.focus()
              return
            }

            if (!otherFileChanges.isEmpty) {
              setContextMenu(null)
              view.focus()
              return
            }
          }
        } catch (error) {
          log.debug('查询语言服务重命名失败，回退到本地重命名', {
            projectRoot,
            path: pathRef.current,
            language,
            error,
          })
          // Fall back to current-file text rename below.
        }
      }

      const changes = buildIdentifierRenameChanges(
        view.state.doc.toString(),
        identifier.text,
        nextName
      )
      if (changes.isEmpty) return

      setContextMenu(null)
      view.dispatch({
        changes,
        selection: { anchor: identifier.from + nextName.length },
      })
      view.focus()
    }

    const selectAllOccurrences = (word: Nullable<WorkbenchIdentifierRange>): void => {
      const view = viewRef.current
      const identifier = word ?? getCurrentIdentifier()
      if (!view || !identifier) return

      const ranges = buildIdentifierSelectionRanges(view.state.doc.toString(), identifier.text)
      if (ranges.isEmpty) return

      setContextMenu(null)
      view.dispatch({
        selection: EditorSelection.create(ranges),
        effects: EditorView.scrollIntoView(identifier.from, { y: 'center', x: 'nearest' }),
      })
      view.focus()
    }

    const selectReferenceOccurrences = async (
      word: Nullable<WorkbenchIdentifierRange>
    ): Promise<void> => {
      const view = viewRef.current
      const identifier = word ?? getCurrentIdentifier()
      if (!view || !identifier) return

      const references = await findWorkbenchLanguageServiceReferences({
        view,
        context: {
          projectRoot,
          path,
          language,
          getOpenTabs: () => openTabsLatest.current,
        },
        position: identifier.from,
      })
      const currentFileReferences = references.filter(
        (location) => location.path === pathRef.current && location.range
      )

      if (!currentFileReferences.isEmpty) {
        const content = view.state.doc.toString()
        const ranges = currentFileReferences
          .map((location) =>
            location.range ? languageServiceRangeToOffsets(content, location.range) : null
          )
          .filter((range): range is NonNullable<typeof range> => isPresent(range))
          .map((range) => EditorSelection.range(range.from, range.to))

        if (!ranges.isEmpty) {
          setContextMenu(null)
          view.dispatch({
            selection: EditorSelection.create(ranges),
            effects: EditorView.scrollIntoView(identifier.from, { y: 'center', x: 'nearest' }),
          })
          view.focus()
          return
        }
      }

      selectAllOccurrences(word)
    }

    const formatDocument = async (): Promise<void> => {
      const view = viewRef.current
      if (!view || view.state.facet(EditorState.readOnly)) return

      const content = view.state.doc.toString()
      if (pathRef.current && usesWorkbenchTypeScriptLanguageService(pathRef.current)) {
        try {
          const result = await getWorkbenchLanguageServiceFormat({
            ...buildWorkbenchLanguageServiceRequestBase({
              projectRoot,
              path: pathRef.current,
              language,
              content,
              openTabs: openTabsLatest.current,
            }),
          })
          const currentFileChange =
            result.ok && pathRef.current
              ? result.data.changes.find((change) => change.path === pathRef.current)
              : null

          if (currentFileChange && !currentFileChange.edits.isEmpty) {
            const nextContent = applyWorkbenchLanguageServiceEditsToContent(
              content,
              currentFileChange.edits
            )
            if (nextContent !== content) {
              setContextMenu(null)
              view.dispatch({
                changes: { from: 0, to: content.length, insert: nextContent },
              })
              view.focus()
              return
            }
          }
        } catch (error) {
          log.debug('查询语言服务格式化失败，回退到轻量格式化', {
            projectRoot,
            path: pathRef.current,
            language,
            error,
          })
        }
      }

      let nextContent = content
      if (languageSupportRef.current.languageId === 'json') {
        try {
          nextContent = `${JSON.stringifyPretty(JSON.parse(content))}\n`
        } catch (error) {
          log.debug('格式化 JSON 文档失败', { error })
          return
        }
      } else {
        nextContent = content
          .split('\n')
          .map((line) => line.replace(/[ \t]+$/g, ''))
          .join('\n')
        if (nextContent.length > 0 && !nextContent.endsWith('\n')) {
          nextContent += '\n'
        }
      }

      if (nextContent === content) return

      setContextMenu(null)
      view.dispatch({
        changes: { from: 0, to: content.length, insert: nextContent },
      })
      view.focus()
    }

    const openEditorContextMenu = (event: ReactMouseEvent<HTMLDivElement>): void => {
      const view = viewRef.current
      if (!view) return

      event.preventDefault()
      const position = view.posAtCoords({ x: event.clientX, y: event.clientY })
      const word = !isPresent(position) ? null : getIdentifierAt(view.state, position)
      const x = Math.min(event.clientX, window.innerWidth - 188)
      const y = Math.min(event.clientY, window.innerHeight - 344)
      setContextMenu({
        x: Math.max(8, x),
        y: Math.max(8, y),
        word,
        canGoToDefinition: isPresent(word) || isPresent(getDefinitionTarget(word)),
      })
    }

    useDismissOnWindowInteract({
      enabled: isPresent(contextMenu),
      onDismiss: () => setContextMenu(null),
      ignoreMouseDown: (event) =>
        event.target instanceof Node && !!contextMenuRef.current?.contains(event.target),
    })
    useBlockWheelScroll(contextMenuRef, isPresent(contextMenu))

    useEffect(() => {
      const handleInstallStateChanged = (): void => {
        setDownloadedLanguagePluginIds(readDownloadedWorkbenchLanguagePluginIds())
      }

      window.addEventListener(
        WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT,
        handleInstallStateChanged
      )

      return () => {
        window.removeEventListener(
          WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT,
          handleInstallStateChanged
        )
      }
    }, [])

    useImperativeHandle(ref, () => ({
      focus: () => {
        viewRef.current?.focus()
      },
      moveToLine: (line, column = 1) => {
        const view = viewRef.current
        if (!view) return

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
        if (!view) return

        view.focus()
        startCompletion(view)
      },
      selectRange: (from, to) => {
        const view = viewRef.current
        if (!view) return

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
      if (!container || viewRef.current) return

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
          syncWorkbenchSelectionState(update.view)
          emitCursorPosition(update.view, callbacksRef.current.onCursorPositionChange)
        }
      })

      const customKeymap = keymap.of([
        {
          key: 'Mod-Space',
          preventDefault: true,
          run: (view) => {
            startCompletion(view)
            return true
          },
        },
        {
          key: 'F12',
          preventDefault: true,
          run: () => {
            void goToDefinitionForWord(getCurrentIdentifier())
            return true
          },
        },
        {
          key: 'Shift-F6',
          preventDefault: true,
          run: () => {
            renameIdentifier(getCurrentIdentifier())
            return true
          },
        },
        {
          key: 'Shift-F12',
          preventDefault: true,
          run: () => {
            void selectReferenceOccurrences(getCurrentIdentifier())
            return true
          },
        },
        {
          key: 'Mod-d',
          preventDefault: true,
          run: (view) => {
            selectNextOccurrence(view)
            return true
          },
        },
        {
          key: 'Mod-/',
          preventDefault: true,
          run: (view) => toggleComment(view),
        },
        {
          key: 'Mod-Alt-l',
          preventDefault: true,
          run: () => {
            void formatDocument()
            return true
          },
        },
        {
          key: 'Mod-]',
          preventDefault: true,
          run: (view) => indentMore(view),
        },
        {
          key: 'Mod-[',
          preventDefault: true,
          run: (view) => indentLess(view),
        },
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

      let activeDefinitionHoverRange: Nullable<WorkbenchDefinitionHoverRange> = null
      let lastDefinitionHoverCoords: Nullable<{ x: number; y: number }> = null
      const setDefinitionHoverRange = (
        view: EditorView,
        range: Nullable<WorkbenchDefinitionHoverRange>
      ): void => {
        if (
          activeDefinitionHoverRange?.from === range?.from &&
          activeDefinitionHoverRange?.to === range?.to
        )
          return

        activeDefinitionHoverRange = range
        view.dispatch({ effects: setWorkbenchDefinitionHoverRange.of(range) })
      }
      const updateDefinitionHoverFromCoords = (
        view: EditorView,
        coords: Nullable<{ x: number; y: number }>,
        isModifierActive: boolean
      ): void => {
        if (!isModifierActive || !coords) {
          setDefinitionHoverRange(view, null)
          return
        }

        const position = view.posAtCoords(coords)
        const word = !isPresent(position) ? null : getIdentifierAt(view.state, position)
        setDefinitionHoverRange(view, word ? { from: word.from, to: word.to } : null)
      }

      const mouseHandlers = EditorView.domEventHandlers({
        mousemove: (event, view) => {
          lastDefinitionHoverCoords = { x: event.clientX, y: event.clientY }
          updateDefinitionHoverFromCoords(
            view,
            lastDefinitionHoverCoords,
            event.metaKey || event.ctrlKey
          )
          return false
        },
        mouseleave: (_event, view) => {
          lastDefinitionHoverCoords = null
          setDefinitionHoverRange(view, null)
          return false
        },
        keydown: (event, view) => {
          updateDefinitionHoverFromCoords(
            view,
            lastDefinitionHoverCoords,
            event.metaKey || event.ctrlKey
          )
          return false
        },
        keyup: (event, view) => {
          if (!event.metaKey && !event.ctrlKey) {
            setDefinitionHoverRange(view, null)
          }
          return false
        },
        blur: (_event, view) => {
          setDefinitionHoverRange(view, null)
          return false
        },
        mousedown: (event, view) => {
          if (event.button !== 0 || (!event.metaKey && !event.ctrlKey)) return false

          const position = view.posAtCoords({ x: event.clientX, y: event.clientY })
          const word = !isPresent(position) ? null : getIdentifierAt(view.state, position)
          if (!word && !getDefinitionTarget(word)) return false

          event.preventDefault()
          void goToDefinitionForWord(word)
          return true
        },
      })

      const state = EditorState.create({
        doc: value,
        extensions: [
          customKeymap,
          ...workbenchCodeMirrorBaseExtensions,
          tooltips({
            parent: toOptional(container),
          }),
          syntaxThemeCompartment.of(getWorkbenchCodeMirrorTheme(workbenchTheme)),
          autocompleteThemeCompartment.of(autocompleteTheme),
          indentUnit.of('  '),
          EditorState.tabSize.of(2),
          workbenchIndentGuideExtension,
          mouseHandlers,
          languageServiceCompartment.of(languageServiceExtensions),
          packageScriptRunCompartment.of(packageScriptRunExtension),
          updateListener,
          languageCompartment.of(languageExtension),
          readOnlyCompartment.of(buildReadOnlyExtensions(readOnly, disabled)),
          completionCompartment.of(
            EditorState.languageData.of(() => [{ autocomplete: completionSource }])
          ),
          lintCompartment.of([
            languageServiceLinter,
            workbenchCodeMirrorLintTheme,
            diagnosticForegroundExtension,
          ]),
          workbenchInlineCompletionExtension(inlineCompletionRuntime),
          workbenchEditorChromeTheme,
        ],
      })
      const view = new EditorView({
        state,
        parent: container,
      })

      viewRef.current = view
      syncWorkbenchSelectionState(view)
      emitCursorPosition(view, callbacksRef.current.onCursorPositionChange)
      if (path) {
        autoFoldedPathRef.current = path
        timers.nextFrame(
          () => {
            if (viewRef.current === view) {
              foldImportBlock(view)
            }
          },
          { label: 'workbench.editor.autoFoldImports' }
        )
      }

      return () => {
        view.destroy()
        viewRef.current = null
      }
    }, [timers])

    useEffect(() => {
      const view = viewRef.current
      if (!view) return

      const currentValue = view.state.doc.toString()
      if (currentValue === value) return

      view.dispatch(
        buildWorkbenchExternalValueSyncTransaction({
          state: view.state,
          value,
          selection: preserveExternalValueSyncSelection(view, value.length),
          annotations: externalValueSync.of(true),
        })
      )
      forceLinting(view)
      emitCursorPosition(view, callbacksRef.current.onCursorPositionChange)
    }, [value])

    useEffect(() => {
      viewRef.current?.dispatch({
        effects: languageCompartment.reconfigure(languageExtension),
      })
    }, [languageCompartment, languageExtension])

    // 已下载但语法 chunk 尚未加载时，按需拉取对应语法并在完成后触发重算。
    useEffect(() => {
      const plugin = languageSupport.plugin
      if (languageSupport.mode !== 'plugin-installed' || !plugin) return
      if (getLoadedWorkbenchLanguagePluginExtension(plugin.id)) return

      let cancelled = false
      void loadWorkbenchLanguagePluginExtension(plugin.id).then((extension) => {
        if (cancelled || !extension) return
        setLanguagePluginLoadNonce((nonce) => nonce + 1)
      })
      return () => {
        cancelled = true
      }
    }, [languageSupport])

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

    useEffect(() => {
      viewRef.current?.dispatch({
        effects: lintCompartment.reconfigure([
          languageServiceLinter,
          workbenchCodeMirrorLintTheme,
          diagnosticForegroundExtension,
        ]),
      })
    }, [diagnosticForegroundExtension, languageServiceLinter, lintCompartment])

    useEffect(() => {
      viewRef.current?.dispatch({
        effects: languageServiceCompartment.reconfigure(languageServiceExtensions),
      })
    }, [languageServiceCompartment, languageServiceExtensions])

    useEffect(() => {
      viewRef.current?.dispatch({
        effects: packageScriptRunCompartment.reconfigure(packageScriptRunExtension),
      })
    }, [packageScriptRunCompartment, packageScriptRunExtension])

    useEffect(() => {
      viewRef.current?.dispatch({
        effects: syntaxThemeCompartment.reconfigure(getWorkbenchCodeMirrorTheme(workbenchTheme)),
      })
    }, [syntaxThemeCompartment, workbenchTheme])

    useEffect(() => {
      viewRef.current?.dispatch({
        effects: autocompleteThemeCompartment.reconfigure(autocompleteTheme),
      })
    }, [autocompleteTheme, autocompleteThemeCompartment])

    useEffect(() => {
      const view = viewRef.current
      if (!view || !path || autoFoldedPathRef.current === path) return

      autoFoldedPathRef.current = path
      timers.nextFrame(
        () => {
          if (viewRef.current === view) {
            foldImportBlock(view)
          }
        },
        { label: 'workbench.editor.autoFoldImports' }
      )
    }, [path, timers, value])

    return (
      <>
        <div
          ref={containerRef}
          className={styles.codeMirrorEditor}
          data-line-count={getWorkbenchEditorLineCount(value)}
          data-language-support={languageSupport.mode}
          data-language-plugin={languageSupport.plugin?.id}
          onContextMenu={openEditorContextMenu}
        />
        {!!contextMenu && (
          <div
            ref={contextMenuRef}
            className={styles.editorContextMenu}
            style={{ left: contextMenu.x, top: contextMenu.y }}
            role="menu"
          >
            <button
              type="button"
              role="menuitem"
              disabled={!contextMenu.word || readOnly || disabled}
              onClick={() => renameIdentifier(contextMenu.word)}
            >
              {t('workbench.editorContextRenameSymbol')}
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!contextMenu.canGoToDefinition}
              onClick={() => void goToDefinitionForWord(contextMenu.word)}
            >
              {t('workbench.editorContextGoToDefinition')}
            </button>
            <div className={styles.editorContextMenuDivider} />
            <button
              type="button"
              role="menuitem"
              disabled={readOnly || disabled}
              onClick={() => void formatDocument()}
            >
              {t('workbench.editorContextFormatDocument')}
            </button>
            {isRunnableEditorPath(path) && (
              <button
                type="button"
                role="menuitem"
                disabled={!path || !onRunPackageScript}
                onClick={runCurrentFile}
              >
                {t('workbench.editorContextRun')}
              </button>
            )}
            {isTypeScriptEditorPath(path) && (
              <button
                type="button"
                role="menuitem"
                disabled={!path || !onRunPackageScript}
                onClick={compileCurrentFile}
              >
                {t('workbench.editorContextCompile')}
              </button>
            )}
            <div className={styles.editorContextMenuDivider} />
            <button
              type="button"
              role="menuitem"
              disabled={!path}
              onClick={openLocalHistory}
            >
              {t('workbench.editorContextLocalHistory')}
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!path || !sessionId}
              onClick={openGitHistory}
            >
              {t('workbench.editorContextGitHistory')}
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!path}
              onClick={commentToChat}
            >
              {t('workbench.editorContextComment')}
            </button>
          </div>
        )}
        {!!(isGitHistoryOpen && path) && (
          <FileGitHistoryPanel
            sessionId={sessionId ?? null}
            projectRoot={projectRoot}
            path={path}
            onClose={() => setIsGitHistoryOpen(false)}
          />
        )}
        {!!(isLocalHistoryOpen && path) && (
          <FileLocalHistoryPanel
            projectRoot={projectRoot}
            path={path}
            onRestore={restoreLocalHistorySnapshot}
            onClose={() => setIsLocalHistoryOpen(false)}
          />
        )}
        {!!renamePopup && (
          <RenameInputPopup
            initial={renamePopup.identifier.text}
            left={renamePopup.left}
            top={renamePopup.top}
            onSubmit={(value) => void commitRename(renamePopup.identifier, value)}
            onCancel={() => setRenamePopup(null)}
          />
        )}
      </>
    )
  }
)

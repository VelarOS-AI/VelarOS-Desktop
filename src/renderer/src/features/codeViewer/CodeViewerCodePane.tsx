import { type ReactElement, useEffect, useRef } from 'react'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  Text,
  Transaction,
} from '@codemirror/state'
import { EditorView, keymap, lineNumbers } from '@codemirror/view'
import { useLatest, useMemoizedFn } from 'ahooks'

import type { CodeViewerLineTarget } from './codeViewerTypes'
import { codeViewerHighlight } from './codeViewerHighlight'
import { isCodeViewerPythonPath, resolveCodeViewerLanguage } from './codeViewerLanguage'
import { resolveCodeViewerPythonHighlight } from './codeViewerPythonHighlight'

import styles from '@/styles/features/CodeViewer.module.css'

interface CodeViewerCodePaneProps {
  content: string
  path: Nullable<string>
  /** 快照、截断和差异视图保持只读；真实文本由宿主管理保存与外部变更。 */
  editable?: boolean
  onChange?: (content: string) => void
  onSave?: () => void
  /** 创建后滚动定位到的 1-based 行号（源码链接或内容搜索）。 */
  lineTarget?: CodeViewerLineTarget
}

const ExternalContent = Annotation.define<boolean>()

const codeViewerEditorTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '12.5px',
    backgroundColor: 'transparent',
    color: 'var(--foreground)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily:
      "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace)",
    lineHeight: '1.6',
    overflow: 'auto',
  },
  '.cm-content': { caretColor: 'var(--foreground)' },
  '.cm-gutters': {
    // 行号栏在横向滚动中固定，必须用不透明底色遮住从它下面经过的代码。
    backgroundColor: 'var(--background)',
    color: 'var(--muted-foreground)',
    border: 'none',
  },
  '.cm-lineNumbers .cm-gutterElement': { paddingLeft: '12px', paddingRight: '10px' },
})

/** CodeMirror 文本编辑器；稳定实例保留选择与滚动位置，保存和版本冲突由宿主管理。 */
export function CodeViewerCodePane({
  content,
  path,
  editable = false,
  lineTarget,
  onChange,
  onSave,
}: CodeViewerCodePaneProps): ReactElement {
  const hostRef = useRef<Nullable<HTMLDivElement>>(null)
  const viewRef = useRef<Nullable<EditorView>>(null)
  const lineSeparatorRef = useRef(new Compartment())
  const contentRef = useLatest(content)
  const change = useMemoizedFn((value: string): void => {
    onChange?.(value)
  })
  const save = useMemoizedFn((): void => {
    onSave?.()
  })

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: Text.of(contentRef.current.split(/\r\n?|\n/)),
        extensions: [
          lineNumbers(),
          lineSeparatorRef.current.of(
            EditorState.lineSeparator.of(contentRef.current.includes('\r\n') ? '\r\n' : '\n')
          ),
          ...(editable
            ? [
                history(),
                keymap.of([
                  {
                    key: 'Mod-s',
                    run: () => {
                      save()
                      return true
                    },
                  },
                  ...defaultKeymap,
                  ...historyKeymap,
                  indentWithTab,
                ]),
              ]
            : []),
          EditorView.editable.of(editable),
          EditorState.readOnly.of(!editable),
          ...resolveCodeViewerLanguage(path),
          ...resolveCodeViewerPythonHighlight(path),
          codeViewerHighlight,
          codeViewerEditorTheme,
          EditorView.updateListener.of((update) => {
            if (
              update.docChanged &&
              update.transactions.some((transaction) => !transaction.annotation(ExternalContent))
            )
              change(update.state.sliceDoc())
          }),
        ],
      }),
    })

    viewRef.current = view
    return () => {
      viewRef.current = null
      view.destroy()
    }
  }, [change, contentRef, editable, path, save])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const nextDocument = Text.of(content.split(/\r\n?|\n/))
    const documentChanged = !view.state.doc.eq(nextDocument)
    const lineSeparator = content.includes('\r\n') ? '\r\n' : '\n'
    if (!documentChanged && view.state.lineBreak === lineSeparator) return
    const nextLength = nextDocument.length
    view.dispatch({
      ...(documentChanged
        ? {
            changes: { from: 0, to: view.state.doc.length, insert: nextDocument },
            selection: EditorSelection.create(
              view.state.selection.ranges.map((range) =>
                EditorSelection.range(
                  Math.min(range.anchor, nextLength),
                  Math.min(range.head, nextLength)
                )
              ),
              view.state.selection.mainIndex
            ),
          }
        : {}),
      effects: [
        view.scrollSnapshot(),
        lineSeparatorRef.current.reconfigure(EditorState.lineSeparator.of(lineSeparator)),
      ],
      annotations: [ExternalContent.of(true), Transaction.addToHistory.of(false)],
    })
  }, [content])

  useEffect(() => {
    const view = viewRef.current
    const focusLine = lineTarget?.line
    if (view && focusLine && focusLine > 0 && focusLine <= view.state.doc.lines) {
      const line = view.state.doc.line(focusLine)
      view.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
      })
    }
  }, [editable, lineTarget, path])

  return (
    <div
      ref={hostRef}
      className={styles.codePane}
      data-language={isCodeViewerPythonPath(path) ? 'python' : undefined}
    />
  )
}

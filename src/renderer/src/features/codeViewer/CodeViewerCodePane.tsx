import { type ReactElement, useEffect, useRef } from 'react'
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'

import { isCodeViewerPythonPath, resolveCodeViewerLanguage } from './codeViewerLanguage'
import { resolveCodeViewerPythonHighlight } from './codeViewerPythonHighlight'

import styles from '@/styles/features/codeViewer/CodeViewer.module.css'

interface CodeViewerCodePaneProps {
  content: string
  path: Nullable<string>
  /**
   * 编辑能力的架构留门（kernel-contract 项目区终形）：当前恒为只读,
   * 不接线保存 / 变更链;未来若开放编辑,由宿主翻此开关并自行接内容回流。
   */
  editable?: boolean
  /** 创建后滚动定位到的 1-based 行号（内容搜索命中跳转）。 */
  focusLine?: LooseOptional<number>
}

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

/** 只读代码视图：CodeMirror 基础包 + 静态语言映射,无语言服务 / 无编辑链。 */
export function CodeViewerCodePane({
  content,
  path,
  editable = false,
  focusLine = null,
}: CodeViewerCodePaneProps): ReactElement {
  const hostRef = useRef<Nullable<HTMLDivElement>>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: content,
        extensions: [
          lineNumbers(),
          EditorView.editable.of(editable),
          EditorState.readOnly.of(!editable),
          ...resolveCodeViewerLanguage(path),
          ...resolveCodeViewerPythonHighlight(path),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          codeViewerEditorTheme,
        ],
      }),
    })

    if (focusLine && focusLine > 0 && focusLine <= view.state.doc.lines) {
      const line = view.state.doc.line(focusLine)
      view.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
      })
    }

    return () => {
      view.destroy()
    }
  }, [content, editable, focusLine, path])

  return (
    <div
      ref={hostRef}
      className={styles.codePane}
      data-language={isCodeViewerPythonPath(path) ? 'python' : undefined}
    />
  )
}

import { type ReactElement, useEffect, useRef } from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'

import { buildReadOnlyCodeSearchHighlight } from '@/features/workbench/models/editor/readOnlyCodeSearchHighlight'
import { resolveWorkbenchCodeMirrorLanguage } from '@/features/workbench/models/editor/workbenchCodeMirrorLanguage'
import { getWorkbenchCodeMirrorTheme } from '@/features/workbench/models/editor/workbenchCodeMirrorTheme'
import { readDownloadedWorkbenchLanguagePluginIds } from '@/features/workbench/models/editor/workbenchLanguagePluginInstallState'
import type { WorkbenchThemeId } from '@/features/workbench/models/settings/workbenchPreferences'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface ReadOnlyWorkbenchCodeProps {
  content: string
  path: Nullable<string>
  workbenchTheme: WorkbenchThemeId
  /** 高亮此搜索词的所有出现（大小写不敏感）。 */
  highlightQuery?: string
}

/**
 * 只读代码预览：复用工作台的语法解析与主题（颜色/高亮跟随 workbench 编辑器），
 * 用于历史面板右侧展示某个快照的完整内容。
 */
export function ReadOnlyWorkbenchCode({
  content,
  path,
  workbenchTheme,
  highlightQuery = '',
}: ReadOnlyWorkbenchCodeProps): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<Nullable<EditorView>>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const language = resolveWorkbenchCodeMirrorLanguage(
      path,
      '',
      readDownloadedWorkbenchLanguagePluginIds()
    )

    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: content,
        extensions: [
          lineNumbers(),
          EditorView.editable.of(false),
          EditorState.readOnly.of(true),
          language.extension,
          getWorkbenchCodeMirrorTheme(workbenchTheme),
          buildReadOnlyCodeSearchHighlight(highlightQuery),
        ],
      }),
    })
    viewRef.current = view

    return () => {
      view.destroy()
      viewRef.current = null
    }
  }, [content, path, workbenchTheme, highlightQuery])

  return <div ref={hostRef} className={styles.editorHistoryCodeViewer} />
}

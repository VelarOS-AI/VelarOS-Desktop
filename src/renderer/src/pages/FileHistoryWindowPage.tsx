import { type ReactElement, useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'

import { Log } from '@velaros/core'
import { Result } from '@velaros/core/result'
import { useWorkbenchPreferences } from '@velaros/workbench/hooks/useWorkbenchPreferences'

import {
  type FileHistoryMode,
  FileHistoryView,
} from '@/features/workbench/components/editor/FileHistoryView'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

const log = Log.tag('file-history-window')

interface FileHistoryWindowParams {
  sessionId: Nullable<string>
  projectRoot: string
  path: string
  mode: FileHistoryMode
}

function parseParams(search: string): Nullable<FileHistoryWindowParams> {
  const params = new URLSearchParams(search)
  const projectRoot = params.get('projectRoot')
  const path = params.get('path')
  if (!projectRoot || !path) return null

  return {
    sessionId: params.get('sessionId'),
    projectRoot,
    path,
    mode: params.get('mode') === 'git' ? 'git' : 'local',
  }
}

/** 独立文件历史窗口页：读取 hash query 参数，铺满整窗渲染统一历史视图。 */
export function FileHistoryWindowPage(): ReactElement {
  const location = useLocation()
  const params = useMemo(() => parseParams(location.search), [location.search])
  const preferences = useWorkbenchPreferences()
  const [currentContent, setCurrentContent] = useState('')

  const projectRoot = params?.projectRoot ?? ''
  const path = params?.path ?? ''

  const refreshCurrentContent = useCallback(async (): Promise<void> => {
    if (!projectRoot || !path) return
    try {
      const result = Result.unwrap(
        await rendererIpc.workbench.readWorkbenchFile({ projectRoot, path })
      )
      setCurrentContent(result.content)
    } catch (error) {
      // 读不到（新建/未保存）时按空内容比对即可，不阻断历史浏览。
      setCurrentContent('')
      log.warn('读取当前文件内容失败', { path, error })
    }
  }, [projectRoot, path])

  useEffect(() => {
    void refreshCurrentContent()
  }, [refreshCurrentContent])

  const handleRestore = useCallback(
    (content: string): void => {
      if (!projectRoot || !path) return
      void (async () => {
        try {
          Result.unwrap(
            await rendererIpc.workbench.saveWorkbenchFile({ projectRoot, path, content })
          )
          await refreshCurrentContent()
        } catch (error) {
          log.warn('恢复历史版本写入失败', { path, error })
        }
      })()
    },
    [projectRoot, path, refreshCurrentContent]
  )

  const handleClose = useCallback((): void => {
    window.close()
  }, [])

  if (!params) return <div className={styles.root} />

  const theme = preferences.preferences.theme

  return (
    <div className={styles.root}>
      <div
        className={styles.workbenchShell}
        data-workbench-theme={theme}
        data-velar-theme-scope={theme}
        data-workbench-density={preferences.preferences.density}
        data-workbench-accent={preferences.preferences.accent}
        style={preferences.style}
      >
        <FileHistoryView
          key={`${params.projectRoot}\u0000${params.path}\u0000${params.mode}`}
          sessionId={params.sessionId}
          projectRoot={params.projectRoot}
          path={params.path}
          workbenchTheme={theme}
          initialMode={params.mode}
          currentContent={currentContent}
          onRestore={handleRestore}
          onClose={handleClose}
        />
      </div>
    </div>
  )
}

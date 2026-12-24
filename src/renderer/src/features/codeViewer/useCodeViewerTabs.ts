/** 按会话记住文件标签。只保留无法从磁盘重建的内容，其余在选中时重新读取。 */
import { useLayoutEffect, useState } from 'react'

import { isCodeViewerFileDirty } from './codeViewerFileState'
import type { CodeViewerContentTab } from './codeViewerTypes'

interface SessionTabs {
  tabs: CodeViewerContentTab[]
  activeId: Nullable<string>
  filePanelOpen: boolean
}

const tabsBySession = new Map<string, SessionTabs>()

export function discardCodeViewerTabs(sessionId: string): void {
  tabsBySession.delete(sessionId)
}

export function getSavedFilePanelOpen(sessionId: string): boolean | undefined {
  return tabsBySession.get(sessionId)?.filePanelOpen
}

function snapshotTab(tab: CodeViewerContentTab): CodeViewerContentTab {
  if (tab.kind === 'diff' || (tab.kind === 'file' && (tab.virtual || isCodeViewerFileDirty(tab))))
    return tab

  return {
    kind: 'pending',
    id: tab.id,
    label: tab.label,
    path: tab.path,
    projectRoot: tab.projectRoot,
    mediaType: tab.kind !== 'file' ? tab.mediaType : undefined,
    lineTarget: tab.kind === 'preview' ? undefined : tab.lineTarget,
  }
}

// 上层按会话 ID 重建工作台，迟到的读写结果不会更新新会话。
export function useCodeViewerTabs(sessionId: string, filePanelOpen: boolean) {
  const [contentTabs, setContentTabs] = useState<CodeViewerContentTab[]>(
    () => tabsBySession.get(sessionId)?.tabs ?? []
  )
  const [activeContentTabId, setActiveContentTabId] = useState<Nullable<string>>(
    () => tabsBySession.get(sessionId)?.activeId ?? contentTabs[0]?.id ?? null
  )

  useLayoutEffect(() => {
    if (!contentTabs.length) {
      tabsBySession.delete(sessionId)
      return
    }
    tabsBySession.set(sessionId, {
      tabs: contentTabs.map(snapshotTab),
      activeId: activeContentTabId,
      filePanelOpen,
    })
  }, [activeContentTabId, contentTabs, filePanelOpen, sessionId])

  return { contentTabs, setContentTabs, activeContentTabId, setActiveContentTabId }
}

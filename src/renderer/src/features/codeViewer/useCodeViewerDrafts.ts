import { type Dispatch, type SetStateAction, useEffect, useState } from 'react'

import { isEmpty } from '@velaros-ai/velaros/core'

import { isCodeViewerFileDirty } from './codeViewerFileState'
import type { CodeViewerContentTab } from './codeViewerTypes'

// 仅保留未保存文本；切换会话或收起舞台不会丢草稿，也不缓存预览文件与已保存的大文件。
const draftsByWorkspace = new Map<string, CodeViewerContentTab[]>()

/** 草稿在当前应用窗口内跨舞台卸载保留，按会话和项目隔离。 */
export function useCodeViewerDrafts(
  workspaceKey: string
): [CodeViewerContentTab[], Dispatch<SetStateAction<CodeViewerContentTab[]>>] {
  const [tabs, setTabs] = useState<CodeViewerContentTab[]>(
    () => draftsByWorkspace.get(workspaceKey) ?? []
  )
  useEffect(() => {
    const dirty = tabs.filter((tab) => tab.kind === 'file' && isCodeViewerFileDirty(tab))
    if (!isEmpty(dirty)) draftsByWorkspace.set(workspaceKey, dirty)
    else draftsByWorkspace.delete(workspaceKey)
  }, [tabs, workspaceKey])
  return [tabs, setTabs]
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { toNullable } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import { workbenchHost } from '@velaros/workbench/host'
import { useWorkbenchI18n } from '@velaros/workbench/i18n'
import {
  buildLightEditorTab,
  LIGHT_EDITOR_SESSION_ID,
  saveLightEditorTab,
} from '@velaros/workbench/models/lightEditorModel'
import type { WorkbenchLightEditorTab } from '@velaros/workbench/types/workbenchTypes'

import { useLatest } from '@hooks/generic'
import { useStableWorkbenchMessageTranslate } from '@/runtime/workbench/useStableWorkbenchMessaging'

export interface LightEditorPageModel {
  tabs: WorkbenchLightEditorTab[]
  activeTab: Nullable<WorkbenchLightEditorTab>
  isSaving: boolean
  t: ReturnType<typeof useWorkbenchI18n>['t']
  setActiveTabId: (tabId: string) => void
  closeTab: (tabId: string) => void
  updateActiveTabContent: (content: string) => void
  saveActiveTab: () => Promise<void>
}

export function useLightEditorPageModel(): LightEditorPageModel {
  const { t } = useWorkbenchI18n()
  const { messageLatest, tLatest } = useStableWorkbenchMessageTranslate()
  const [tabs, setTabs] = useState<WorkbenchLightEditorTab[]>([])
  const [activeTabId, setActiveTabId] = useState<Nullable<string>>(null)
  const [isSaving, setIsSaving] = useState(false)
  const pendingPathsRef = useRef(new Set<string>())
  const latestRequestedPathRef = useRef<Nullable<string>>(null)
  const tabsLatest = useLatest(tabs)

  const activeTab = useMemo(
    () => toNullable(tabs.find((tab) => tab.id === activeTabId) ?? tabs.at(-1)),
    [activeTabId, tabs]
  )

  const openFile = useCallback(
    async (path: string): Promise<void> => {
      const normalizedPath = path.trim()
      if (!normalizedPath) return
      latestRequestedPathRef.current = normalizedPath

      if (tabsLatest.current.some((tab) => tab.id === normalizedPath)) {
        setActiveTabId(normalizedPath)
        return
      }
      if (pendingPathsRef.current.has(normalizedPath)) return

      pendingPathsRef.current.add(normalizedPath)

      try {
        const file = Result.unwrap(
          await workbenchHost.kernel.sessions.readLocalAttachmentFile({
            sessionId: LIGHT_EDITOR_SESSION_ID,
            path: normalizedPath,
          })
        )
        const tab = buildLightEditorTab(file)

        setTabs((current) => {
          if (current.some((existing) => existing.id === tab.id)) return current
          return [...current, tab]
        })
        if (latestRequestedPathRef.current === normalizedPath) setActiveTabId(tab.id)
      } catch (error) {
        const appError = AppError.from(error)
        messageLatest.current.error({
          title: tLatest.current('workbench.lightOpenFailedTitle'),
          description: appError.message,
        })
      } finally {
        pendingPathsRef.current.delete(normalizedPath)
      }
    },
    [messageLatest, tLatest, tabsLatest]
  )

  useEffect(() => {
    let disposed = false

    workbenchHost.shell
      .getLightOpenFiles()
      .then(async (paths) => {
        for (const path of paths) {
          if (disposed) return
          await openFile(path)
        }
      })
      .catch((error: any) => {
        const appError = AppError.from(error)
        messageLatest.current.error({
          title: tLatest.current('workbench.lightOpenFailedTitle'),
          description: appError.message,
        })
      })

    const unsubscribe = workbenchHost.shell.onLightOpenFile((path) => {
      void openFile(path)
    })

    return () => {
      disposed = true
      unsubscribe()
    }
  }, [messageLatest, openFile, tLatest])

  const closeTab = useCallback(
    (tabId: string): void => {
      setTabs((current) => current.filter((tab) => tab.id !== tabId))
      setActiveTabId((current) => {
        if (current !== tabId) return current

        const index = tabs.findIndex((tab) => tab.id === tabId)
        return tabs[index + 1]?.id || tabs[index - 1]?.id || null
      })
    },
    [tabs]
  )

  const updateActiveTabContent = useCallback(
    (content: string): void => {
      setTabs((current) => {
        const targetId = activeTabId ?? current.at(-1)?.id
        if (!targetId) return current

        return current.map((tab) => (tab.id === targetId ? { ...tab, content } : tab))
      })
    },
    [activeTabId]
  )

  const saveActiveTab = useCallback(async (): Promise<void> => {
    const tab =
      tabsLatest.current.find((entry) => entry.id === activeTabId) ?? tabsLatest.current.at(-1)
    if (!tab || tab.truncated || isSaving) return

    try {
      setIsSaving(true)
      const saved = await saveLightEditorTab(tab, {
        saveWorkbenchFile: (request) => workbenchHost.kernel.project.saveWorkbenchFile(request),
        writeLocalAttachmentFile: (request) => workbenchHost.kernel.sessions.writeLocalAttachmentFile(request),
      })
      setTabs((current) =>
        current.map((entry) =>
          entry.id === tab.id
            ? {
                ...entry,
                size: saved.size,
                modifiedAt: saved.modifiedAt,
              }
            : entry
        )
      )
      messageLatest.current.success({
        title: tLatest.current('workbench.saveSucceeded'),
      })
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.error({
        title: tLatest.current('workbench.saveFileFailed'),
        description: appError.message,
      })
    } finally {
      setIsSaving(false)
    }
  }, [activeTabId, isSaving, messageLatest, tLatest, tabsLatest])

  return {
    tabs,
    activeTab,
    isSaving,
    t,
    setActiveTabId,
    closeTab,
    updateActiveTabContent,
    saveActiveTab,
  }
}

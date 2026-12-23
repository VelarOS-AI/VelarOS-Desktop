/** 项目文件浏览、编辑与差异预览；文件标签和草稿按会话保留。 */
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { FileCodeIcon } from '@phosphor-icons/react/dist/csr/FileCode'
import type { ProjectRootEntry } from '@velaros/ipc'
import { useLatest, useMemoizedFn } from 'ahooks'

import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { isEmpty, isFalse, Log, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { currentPlatform as platformCompatibility } from '@velaros-ai/velaros/core/platform'
import { Result } from '@velaros-ai/velaros/core/result'

import { CodeViewerCodePane } from '@/features/codeViewer/CodeViewerCodePane'
import { CodeViewerDiffPane } from '@/features/codeViewer/CodeViewerDiffPane'
import {
  isCodeViewerFileDirty,
  mergeCodeViewerFile,
} from '@/features/codeViewer/codeViewerFileState'
import { CodeViewerFileIcon } from '@/features/codeViewer/CodeViewerFileIcon'
import { CodeViewerFileTree } from '@/features/codeViewer/CodeViewerFileTree'
import {
  fileNameOfPath,
  normalizeWorkspaceRootPath,
  resolveWorkspaceRelativePath,
} from '@/features/codeViewer/codeViewerPaths'
import { CodeViewerPreviewPane } from '@/features/codeViewer/CodeViewerPreviewPane'
import { resolveCodeViewerPreviewRenderer } from '@/features/codeViewer/codeViewerPreviewRegistry'
import { CodeViewerTabBar } from '@/features/codeViewer/CodeViewerTabBar'
import {
  type CodeViewerAuxiliaryTab,
  type CodeViewerContentTab,
  type CodeViewerFileRequest,
  type CodeViewerFileTab,
  type CodeViewerGitDecorations,
  type CodeViewerGitStatusKind,
  type CodeViewerPreviewTab,
  EMPTY_CODE_VIEWER_GIT_DECORATIONS,
} from '@/features/codeViewer/codeViewerTypes'
import { useCodeViewerTabs } from '@/features/codeViewer/useCodeViewerTabs'
import { useWorkspaceFilesChangedRefresh } from '@/hooks/workspace/useWorkspaceFilesChangedRefresh'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'
import {
  findWorkspaceRootForPath,
  resolveWorkspacePath,
} from '@/utils/workspace/workspacePath.utils'

import chatStyles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'
import styles from '@/styles/features/CodeViewer.module.css'

const FileReadMaxChars = 1_500_000

interface ProjectFileStageProps {
  tabHost?: LooseOptional<HTMLDivElement>
  auxiliaryTabs?: CodeViewerAuxiliaryTab[]
  onActivateFile?: () => void
  projectRoots: readonly ProjectRootEntry[]
  embeddedChrome: {
    filePanelWidth: number
    isFilePanelInline: boolean
    isFilePanelOpen: boolean
    onFilePanelResizePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
  }
  onRequestedFileChangeConsumed?: () => void
  onRequestedFilesConsumed(files: ReadonlyArray<CodeViewerFileRequest>): void
  requestedFileChangeEntry?: LooseOptional<FileChangeSummaryListEntry>
  requestedFiles: ReadonlyArray<CodeViewerFileRequest>
  sessionId: string
  workspaceRootPath: Nullable<string>
}

interface StageOpenError {
  path: string
  message: string
}

function resolveGitStatusKind(
  indexStatus: string,
  workTreeStatus: string
): CodeViewerGitStatusKind {
  if (workTreeStatus === 'D' || indexStatus === 'D') return 'deleted'
  if (workTreeStatus === '?' || indexStatus === '?' || indexStatus === 'A') return 'added'
  return 'modified'
}

export function ProjectFileStage({
  tabHost,
  auxiliaryTabs = [],
  onActivateFile,
  projectRoots,
  embeddedChrome,
  onRequestedFileChangeConsumed,
  onRequestedFilesConsumed,
  requestedFileChangeEntry = null,
  requestedFiles,
  sessionId,
  workspaceRootPath,
}: ProjectFileStageProps): ReactElement {
  const { t } = useI18n()
  const { contentTabs, setContentTabs, activeContentTabId, setActiveContentTabId } =
    useCodeViewerTabs(sessionId, embeddedChrome.isFilePanelOpen)
  const [openError, setOpenError] = useState<Nullable<StageOpenError>>(null)
  const [savingTabId, setSavingTabId] = useState<Nullable<string>>(null)
  const [closingTabId, setClosingTabId] = useState<Nullable<string>>(null)
  const [gitDecorations, setGitDecorations] = useState<CodeViewerGitDecorations>(
    EMPTY_CODE_VIEWER_GIT_DECORATIONS
  )
  const [filesChangedCount, setFilesChangedCount] = useState(0)
  const dispatchedFiles = useRef(new WeakSet<CodeViewerFileRequest>())
  const focusVersion = useRef(0)
  const fileReadVersions = useRef(new Map<string, number>())
  const contentTabsLatest = useLatest(contentTabs)
  const activeContentTabIdLatest = useLatest(activeContentTabId)

  const activeAuxiliaryTab = auxiliaryTabs.find((tab) => tab.active)
  const activeContentTab = toNullable(contentTabs.find((tab) => tab.id === activeContentTabId))

  const upsertContentTab = useMemoizedFn(
    (
      tab: CodeViewerContentTab,
      options: { focus?: boolean; existingOnly?: boolean; restoring?: CodeViewerContentTab } = {}
    ): void => {
      const focus = !isFalse(options.focus)
      setContentTabs((current) => {
        const existingIndex = current.findIndex((item) => item.id === tab.id)
        // 读取期间可能已经关闭或重新打开同一路径，旧结果只替换原占位标签。
        if (options.restoring && current[existingIndex] !== options.restoring) return current
        if (existingIndex < 0) return options.existingOnly ? current : [...current, tab]

        const next = [...current]
        const existing = current[existingIndex]!
        next[existingIndex] =
          existing.kind === 'file' && tab.kind === 'file' ? mergeCodeViewerFile(existing, tab) : tab
        return next
      })
      if (focus) setActiveContentTabId(tab.id)
    }
  )

  const closeContentTab = useMemoizedFn((tabId: string, discard = false): void => {
    const current = contentTabsLatest.current
    const closing = current.find((tab) => tab.id === tabId)
    if (!discard && closing?.kind === 'file' && isCodeViewerFileDirty(closing)) {
      setClosingTabId(tabId)
      return
    }
    setClosingTabId(null)
    const closedIndex = current.findIndex((tab) => tab.id === tabId)
    const remaining = current.filter((tab) => tab.id !== tabId)
    setContentTabs(remaining)

    if (activeContentTabIdLatest.current !== tabId) return

    const neighbor = toNullable(remaining[Math.min(Math.max(closedIndex, 0), remaining.length - 1)])
    setActiveContentTabId(neighbor ? neighbor.id : null)
    if (!neighbor && !activeAuxiliaryTab) auxiliaryTabs[0]?.onSelect()
  })

  const selectContentTab = useMemoizedFn((tabId: string): void => {
    focusVersion.current += 1
    setOpenError(null)
    setActiveContentTabId(tabId)
    onActivateFile?.()
  })

  const readPreview = useMemoizedFn(
    async (
      path: string,
      rendererId: string,
      projectRoot: Nullable<string>
    ): Promise<CodeViewerPreviewTab> => {
      const absolutePath = projectRoot
        ? platformCompatibility.joinPathText(projectRoot, path)
        : path
      const label = fileNameOfPath(path)
      const baseTab = {
        kind: 'preview',
        id: `binary-preview:${platformCompatibility.normalizePathTextForComparison(absolutePath)}`,
        path,
        label,
        rendererId,
        absolutePath,
        projectRoot,
      } satisfies Omit<CodeViewerPreviewTab, 'file'>

      try {
        const file = Result.unwrap(
          await rendererIpc.chat.readLocalAttachmentFile({ sessionId, path: absolutePath })
        )
        return {
          ...baseTab,
          file: {
            path: file.path,
            label,
            size: file.size,
            mediaType: file.mediaType,
            data: file.data,
          },
        }
      } catch (error) {
        // 仍允许从降级卡使用系统应用打开。
        return { ...baseTab, file: null, loadError: AppError.from(error).message }
      }
    }
  )

  const readText = useMemoizedFn(
    async (path: string, projectRoot: Nullable<string>): Promise<CodeViewerFileTab> => {
      if (projectRoot) {
        const file = Result.unwrap(
          await rendererIpc.project.readProjectFile({
            sessionId,
            projectRoot,
            path,
            maxChars: FileReadMaxChars,
          })
        )
        return {
          kind: 'file',
          id: `file:${projectRoot}:${file.path}`,
          path: file.path,
          label: fileNameOfPath(file.path),
          content: file.content,
          truncated: file.truncated,
          projectRoot,
          diskContent: file.content,
          revision: file.revision,
        }
      }

      const file = Result.unwrap(
        await rendererIpc.chat.readLocalAttachmentFile({ sessionId, path })
      )
      const content = new TextDecoder().decode(file.data.subarray(0, FileReadMaxChars * 4))
      const truncated = content.length > FileReadMaxChars || file.data.length > FileReadMaxChars * 4
      const visibleContent = content.slice(0, FileReadMaxChars)
      const binary =
        visibleContent.includes('\u0000') || /\uFFFD{4,}/u.test(visibleContent.slice(0, 4_000))
      return {
        kind: 'file',
        id: `system-file:${platformCompatibility.normalizePathTextForComparison(path)}`,
        path,
        label: file.name || fileNameOfPath(path),
        content: binary ? '' : visibleContent,
        truncated,
        binary,
      }
    }
  )

  const openWorkspaceFile = useMemoizedFn(
    async (
      path: string,
      options: {
        focus?: boolean
        focusLine?: number
        projectRoot?: LooseOptional<string>
        existingOnly?: boolean
        restoring?: Extract<CodeViewerContentTab, { kind: 'pending' }>
      } = {}
    ): Promise<boolean> => {
      const { projectRoot = workspaceRootPath, restoring } = options
      const version = isFalse(options.focus) ? null : ++focusVersion.current
      const readKey = `${projectRoot}:${path}`
      const readVersion = (fileReadVersions.current.get(readKey) ?? 0) + 1
      fileReadVersions.current.set(readKey, readVersion)
      try {
        const previewRenderer = resolveCodeViewerPreviewRenderer(path)
        const tab = previewRenderer
          ? await readPreview(path, previewRenderer.id, projectRoot)
          : await readText(path, projectRoot)
        if (fileReadVersions.current.get(readKey) !== readVersion) return false
        const focus = version === focusVersion.current
        if (tab.kind === 'file' && options.focusLine) tab.lineTarget = { line: options.focusLine }
        if (focus) setOpenError(null)
        upsertContentTab(tab, { focus, existingOnly: options.existingOnly, restoring })
        return true
      } catch (error) {
        if (fileReadVersions.current.get(readKey) !== readVersion) return false
        const message = AppError.from(error).message
        if (restoring)
          upsertContentTab({ ...restoring, loadError: message }, { focus: false, restoring })
        if (version === focusVersion.current) setOpenError({ path, message })
        return false
      }
    }
  )

  useEffect(() => {
    if (activeContentTab?.kind !== 'pending' || activeContentTab.loadError) return
    void openWorkspaceFile(activeContentTab.path, {
      projectRoot: activeContentTab.projectRoot ?? null,
      focusLine: activeContentTab.lineTarget?.line,
      focus: false,
      restoring: activeContentTab,
    })
  }, [activeContentTab, openWorkspaceFile])

  const editContent = useMemoizedFn((tabId: string, content: string): void => {
    setContentTabs((tabs) =>
      tabs.map((tab) => (tab.id === tabId && tab.kind === 'file' ? { ...tab, content } : tab))
    )
  })

  const saveContent = useMemoizedFn(async (tabId: string): Promise<void> => {
    const tab = contentTabsLatest.current.find((item) => item.id === tabId)
    if (
      !tab ||
      tab.kind !== 'file' ||
      !tab.revision ||
      !tab.projectRoot ||
      tab.externalRevision ||
      tab.virtual ||
      tab.truncated ||
      savingTabId
    )
      return
    setSavingTabId(tab.id)
    try {
      const saved = Result.unwrap(
        await rendererIpc.project.writeProjectFile({
          sessionId,
          projectRoot: tab.projectRoot,
          path: tab.path,
          content: tab.content,
          expectedRevision: tab.revision,
        })
      )
      setContentTabs((tabs) =>
        tabs.map((current) =>
          current.id === tab.id && current.kind === 'file'
            ? {
                ...current,
                diskContent: saved.content,
                revision: saved.revision,
                externalContent: undefined,
                externalRevision: undefined,
              }
            : current
        )
      )
      setOpenError(null)
    } catch (error) {
      await openWorkspaceFile(tab.path, {
        projectRoot: tab.projectRoot,
        focus: false,
        existingOnly: true,
      })
      setOpenError({ path: tab.path, message: AppError.from(error).message })
    } finally {
      setSavingTabId(null)
    }
  })

  const resolveExternalChange = useMemoizedFn((tabId: string, keepDraft: boolean): void => {
    setContentTabs((tabs) =>
      tabs.map((tab) => {
        if (tab.id !== tabId || tab.kind !== 'file' || !tab.externalRevision) return tab
        return {
          ...tab,
          content: keepDraft ? tab.content : tab.externalContent!,
          diskContent: tab.externalContent!,
          revision: tab.externalRevision,
          externalContent: undefined,
          externalRevision: undefined,
        }
      })
    )
  })

  const openFileChangeEntry = useMemoizedFn(
    async (entry: FileChangeSummaryListEntry): Promise<void> => {
      const entryRoot = normalizeWorkspaceRootPath(entry.rootPath)
      const activeRoot = normalizeWorkspaceRootPath(workspaceRootPath)
      const isForeignRoot = !!entryRoot && entryRoot !== activeRoot

      const opened = await openWorkspaceFile(entry.path, {
        projectRoot: isForeignRoot ? entry.rootPath! : workspaceRootPath,
      })
      if (opened) return

      // 磁盘读取失败（文件已删除 / 根不可达）时退回改动预览快照的 after 内容。
      const lastPreview = entry.previews?.[entry.previews.length - 1]
      if (!lastPreview) return

      setOpenError(null)
      upsertContentTab({
        kind: 'file',
        id: `preview:${entry.rootPath ?? ''}:${entry.path}`,
        path: entry.path,
        label: fileNameOfPath(entry.path),
        content: lastPreview.afterContent,
        truncated: false,
        virtual: true,
      })
    }
  )

  useEffect(() => {
    if (!requestedFileChangeEntry) return

    void openFileChangeEntry(requestedFileChangeEntry).finally(() =>
      onRequestedFileChangeConsumed?.()
    )
  }, [onRequestedFileChangeConsumed, openFileChangeEntry, requestedFileChangeEntry])

  useEffect(() => {
    if (isEmpty(requestedFiles)) return
    for (const request of requestedFiles) {
      if (dispatchedFiles.current.has(request)) continue
      dispatchedFiles.current.add(request)
      const workspacePath = resolveWorkspacePath(request.path)
      const projectRoot = findWorkspaceRootForPath(workspacePath, projectRoots)?.path ?? null
      const path = projectRoot
        ? resolveWorkspaceRelativePath(workspacePath, projectRoot)
        : workspacePath
      if (path && path !== '.')
        void openWorkspaceFile(path, { projectRoot, focusLine: request.focusLine })
    }
    onRequestedFilesConsumed(requestedFiles)
  }, [onRequestedFilesConsumed, openWorkspaceFile, projectRoots, requestedFiles])

  useWorkspaceFilesChangedRefresh({
    sessionId,
    rootPath: workspaceRootPath,
    enabled: !!workspaceRootPath,
    onChanged: () => {
      setFilesChangedCount((count) => count + 1)
    },
  })

  // 长任务尚未收尾时也可能产生新文件；重新打开文件栏时读取当前磁盘状态。
  useEffect(() => {
    if (embeddedChrome.isFilePanelOpen) setFilesChangedCount((count) => count + 1)
  }, [embeddedChrome.isFilePanelOpen])

  // git 装饰读项目根的 git status；文件变了（每轮结束）就重读一次。
  useEffect(() => {
    if (!sessionId || !workspaceRootPath) return

    let cancelled = false
    void (async () => {
      try {
        const status = Result.unwrap(
          await rendererIpc.project.getProjectGitStatus({
            sessionId,
            projectRoot: workspaceRootPath,
          })
        )
        if (cancelled) return

        const nextDecorations = new Map<string, CodeViewerGitStatusKind>()
        for (const entry of status.entries) {
          nextDecorations.set(
            entry.path,
            resolveGitStatusKind(entry.indexStatus, entry.workTreeStatus)
          )
        }
        setGitDecorations(nextDecorations)
      } catch (error) {
        Log.tag('ProjectFiles').caught('读取项目 Git 状态失败', error)
        if (!cancelled) setGitDecorations(EMPTY_CODE_VIEWER_GIT_DECORATIONS)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [filesChangedCount, sessionId, workspaceRootPath])

  // 外部（agent / 其他工具）改动文件时,静默重读当前激活的磁盘文件选项卡,避免陈旧视图。
  useEffect(() => {
    if (filesChangedCount <= 0) return

    for (const tab of contentTabsLatest.current) {
      if (tab.kind !== 'file' || tab.projectRoot !== workspaceRootPath || tab.virtual) continue
      void openWorkspaceFile(tab.path, {
        projectRoot: tab.projectRoot,
        focus: false,
        existingOnly: true,
      })
    }
  }, [activeContentTabIdLatest, contentTabsLatest, filesChangedCount, openWorkspaceFile])

  const selectedTreePath =
    activeContentTab?.kind === 'file' && activeContentTab.projectRoot === workspaceRootPath
      ? activeContentTab.path
      : activeContentTab?.kind === 'preview' && workspaceRootPath
        ? resolveWorkspaceRelativePath(activeContentTab.absolutePath, workspaceRootPath)
        : null

  const tabs = (
    <CodeViewerTabBar
      tabs={[...contentTabs, ...auxiliaryTabs]}
      activeTabId={activeAuxiliaryTab?.id ?? activeContentTabId}
      onSelectContentTab={selectContentTab}
      onCloseContentTab={closeContentTab}
    />
  )
  return (
    <div
      className={`${chatStyles.embeddedProjectViewer} ${styles.viewerShell}`}
      data-file-panel-open={!!workspaceRootPath && embeddedChrome.isFilePanelOpen}
      data-file-panel-inline={embeddedChrome.isFilePanelInline}
      style={
        { '--code-viewer-file-pane-width': `${embeddedChrome.filePanelWidth}px` } as CSSProperties
      }
    >
      {workspaceRootPath && (
        <aside className={styles.viewerFilePane}>
          <CodeViewerFileTree
            key={workspaceRootPath}
            sessionId={sessionId}
            workspaceRootPath={workspaceRootPath}
            selectedPath={activeAuxiliaryTab ? null : selectedTreePath}
            gitDecorations={gitDecorations}
            refreshKey={filesChangedCount}
            onOpenFile={(path, options) => {
              onActivateFile?.()
              void openWorkspaceFile(path, { focusLine: options?.focusLine })
            }}
          />
        </aside>
      )}
      {workspaceRootPath && embeddedChrome.isFilePanelOpen && (
        <div
          className={styles.viewerFileResizeHandle}
          role="separator"
          aria-orientation="vertical"
          aria-label={t('codeViewer.resizeFilePane')}
          onPointerDown={embeddedChrome.onFilePanelResizePointerDown}
        />
      )}
      <section className={styles.viewerMainPane}>
        {tabHost ? createPortal(tabs, tabHost) : tabs}
        {!activeAuxiliaryTab && !!openError && (
          <div className={styles.openErrorBanner}>
            <Text tone="secondary">
              {t('codeViewer.openFailed', { path: openError.path })} {openError.message}
            </Text>
          </div>
        )}
        {closingTabId && (
          <div
            className={styles.fileNotice}
            role="alertdialog"
            aria-label={t('codeViewer.unsavedChanges')}
          >
            <span>{t('codeViewer.unsavedChanges')}</span>
            <button type="button" onClick={() => closeContentTab(closingTabId, true)}>
              {t('codeViewer.discardChanges')}
            </button>
            <button type="button" onClick={() => setClosingTabId(null)}>
              {t('codeViewer.keepEditing')}
            </button>
          </div>
        )}
        {activeAuxiliaryTab?.content}
        <div className={styles.viewerContent} hidden={!!activeAuxiliaryTab}>
          {activeContentTab ? (
            activeContentTab.kind === 'pending' ? (
              <div className={styles.previewLoading} role="status">
                <Text tone="secondary">
                  {activeContentTab.loadError
                    ? t('codeViewer.openFailed', { path: activeContentTab.path }) +
                      ' ' +
                      activeContentTab.loadError
                    : t('common.loading')}
                </Text>
              </div>
            ) : activeContentTab.kind === 'file' && activeContentTab.binary ? (
              <div className={styles.viewerEmpty}>
                <CodeViewerFileIcon fileName={activeContentTab.path} size={24} />
                <Text>{activeContentTab.label}</Text>
                <Text tone="secondary">{t('codeViewer.binaryPreviewUnsupported')}</Text>
              </div>
            ) : activeContentTab.kind === 'file' ? (
              <div className={styles.codePaneHost}>
                {!!activeContentTab.externalRevision && (
                  <div className={styles.fileNotice} role="status">
                    <span>{t('codeViewer.externalChange')}</span>
                    <button
                      type="button"
                      onClick={() => resolveExternalChange(activeContentTab.id, false)}
                    >
                      {t('codeViewer.reloadDisk')}
                    </button>
                    <button
                      type="button"
                      onClick={() => resolveExternalChange(activeContentTab.id, true)}
                    >
                      {t('codeViewer.keepDraft')}
                    </button>
                  </div>
                )}
                {activeContentTab.truncated && (
                  <div className={styles.truncatedNotice}>{t('codeViewer.truncatedNotice')}</div>
                )}
                {activeContentTab.virtual && (
                  <div className={styles.truncatedNotice}>
                    {t('codeViewer.previewSnapshotNotice')}
                  </div>
                )}
                <CodeViewerCodePane
                  key={activeContentTab.id}
                  content={activeContentTab.content}
                  path={activeContentTab.path}
                  lineTarget={activeContentTab.lineTarget}
                  editable={
                    !!activeContentTab.projectRoot &&
                    !activeContentTab.virtual &&
                    !activeContentTab.truncated
                  }
                  onChange={(content) => editContent(activeContentTab.id, content)}
                  onSave={() => {
                    void saveContent(activeContentTab.id)
                  }}
                />
                {!!activeContentTab.projectRoot &&
                  !activeContentTab.virtual &&
                  !activeContentTab.truncated && (
                    <div className={styles.fileStatusBar}>
                      <span role="status">
                        {t(
                          isCodeViewerFileDirty(activeContentTab)
                            ? 'codeViewer.unsaved'
                            : 'codeViewer.saved'
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={
                          !isCodeViewerFileDirty(activeContentTab) ||
                          !!savingTabId ||
                          !!activeContentTab.externalRevision
                        }
                        onClick={() => {
                          void saveContent(activeContentTab.id)
                        }}
                      >
                        {t(
                          savingTabId === activeContentTab.id
                            ? 'codeViewer.saving'
                            : 'codeViewer.save'
                        )}
                      </button>
                    </div>
                  )}
              </div>
            ) : activeContentTab.kind === 'preview' ? (
              <CodeViewerPreviewPane
                tab={activeContentTab}
                onOpenExternally={() => {
                  void rendererIpc.system.openPath(sessionId, activeContentTab.absolutePath)
                }}
              />
            ) : (
              <CodeViewerDiffPane
                beforeContent={activeContentTab.beforeContent}
                afterContent={activeContentTab.afterContent}
              />
            )
          ) : (
            <div className={styles.viewerEmpty}>
              <FileCodeIcon size={28} />
              <Text>{t('codeViewer.emptyTitle')}</Text>
              <Text tone="secondary">{t('codeViewer.emptyDescription')}</Text>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}

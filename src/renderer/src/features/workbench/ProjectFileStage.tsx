/** 项目文件浏览、编辑与差异预览；未保存草稿按会话和项目保留。 */
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from 'react'
import { FileCodeIcon } from '@phosphor-icons/react/dist/csr/FileCode'
import type { ProjectRootEntry } from '@velaros/ipc'
import { useLatest, useMemoizedFn } from 'ahooks'

import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import { FileTypeIcon } from '@velaros-ai/ui/primitives/display/FileTypeIcon'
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
  type CodeViewerDiffTab,
  type CodeViewerGitDecorations,
  type CodeViewerGitStatusKind,
  type CodeViewerPreviewTab,
  EMPTY_CODE_VIEWER_GIT_DECORATIONS,
} from '@/features/codeViewer/codeViewerTypes'
import { useCodeViewerDrafts } from '@/features/codeViewer/useCodeViewerDrafts'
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
  projectRoots: readonly ProjectRootEntry[]
  auxiliaryTabs?: CodeViewerAuxiliaryTab[]
  embeddedChrome: {
    filePanelWidth: number
    isFilePanelInline: boolean
    isFilePanelOpen: boolean
    onFilePanelResizePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
  }
  onRequestedFileChangeConsumed?: () => void
  onRequestedReviewFileChangesConsumed?: () => void
  onRequestedFilesConsumed(files: ReadonlyArray<{ path: string }>): void
  onStageAuxiliaryTabsInactive?: () => void
  requestedFileChangeEntry?: LooseOptional<FileChangeSummaryListEntry>
  requestedReviewFileChangeEntries?: LooseOptional<FileChangeSummaryListEntry[]>
  requestedFiles: ReadonlyArray<{ path: string }>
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

function buildDiffTabFromEntry(entry: FileChangeSummaryListEntry): Nullable<CodeViewerDiffTab> {
  const previews = entry.previews ?? []
  const firstPreview = previews[0]
  const lastPreview = previews[previews.length - 1]
  if (!firstPreview || !lastPreview) return null

  return {
    kind: 'diff',
    id: `diff:${entry.rootPath ?? ''}:${entry.path}`,
    path: entry.path,
    label: fileNameOfPath(entry.path),
    beforeContent: firstPreview.beforeContent,
    afterContent: lastPreview.afterContent,
  }
}

export function ProjectFileStage({
  projectRoots,
  auxiliaryTabs = [],
  embeddedChrome,
  onRequestedFileChangeConsumed,
  onRequestedReviewFileChangesConsumed,
  onRequestedFilesConsumed,
  onStageAuxiliaryTabsInactive,
  requestedFileChangeEntry = null,
  requestedReviewFileChangeEntries = null,
  requestedFiles,
  sessionId,
  workspaceRootPath,
}: ProjectFileStageProps): ReactElement {
  const { t } = useI18n()
  const [contentTabs, setContentTabs] = useCodeViewerDrafts(sessionId)
  const [activeContentTabId, setActiveContentTabId] = useState<Nullable<string>>(() =>
    toNullable(contentTabs[0]?.id)
  )
  const [openError, setOpenError] = useState<Nullable<StageOpenError>>(null)
  const [savingTabId, setSavingTabId] = useState<Nullable<string>>(null)
  const [closingTabId, setClosingTabId] = useState<Nullable<string>>(null)
  const [gitDecorations, setGitDecorations] = useState<CodeViewerGitDecorations>(
    EMPTY_CODE_VIEWER_GIT_DECORATIONS
  )
  const [filesChangedCount, setFilesChangedCount] = useState(0)
  const dispatchedFiles = useRef(new WeakSet<{ path: string }>())
  const focusVersion = useRef(0)
  const fileReadVersions = useRef(new Map<string, number>())
  const contentTabsLatest = useLatest(contentTabs)
  const activeContentTabIdLatest = useLatest(activeContentTabId)

  const activeAuxiliaryTab = toNullable(auxiliaryTabs.find((tab) => tab.active))
  const activeContentTab = activeAuxiliaryTab
    ? null
    : toNullable(contentTabs.find((tab) => tab.id === activeContentTabId))

  const upsertContentTab = useMemoizedFn(
    (
      tab: CodeViewerContentTab,
      options: { focus?: boolean; existingOnly?: boolean } = {}
    ): void => {
      const focus = !isFalse(options.focus)
      setContentTabs((current) => {
        const existingIndex = current.findIndex((item) => item.id === tab.id)
        if (existingIndex < 0) return options.existingOnly ? current : [...current, tab]

        const next = [...current]
        const existing = current[existingIndex]!
        next[existingIndex] =
          existing.kind === 'file' && tab.kind === 'file' ? mergeCodeViewerFile(existing, tab) : tab
        return next
      })
      if (focus) {
        setActiveContentTabId(tab.id)
        onStageAuxiliaryTabsInactive?.()
      }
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
  })

  const selectContentTab = useMemoizedFn((tabId: string): void => {
    focusVersion.current += 1
    setOpenError(null)
    setActiveContentTabId(tabId)
    onStageAuxiliaryTabsInactive?.()
  })

  /** 注册表命中的二进制预览文件：走附件读取通道拿字节,读取失败也建 preview 选项卡（降级卡外开）。 */
  const openWorkspacePreviewFile = useMemoizedFn(
    async (
      path: string,
      previewRendererId: string,
      projectRoot: Nullable<string>,
      shouldFocus: () => boolean
    ): Promise<boolean> => {
      const absolutePath = projectRoot
        ? platformCompatibility.joinPathText(projectRoot, path)
        : path
      const label = fileNameOfPath(path)
      const baseTab = {
        kind: 'preview',
        id: `binary-preview:${platformCompatibility.normalizePathTextForComparison(absolutePath)}`,
        path,
        label,
        rendererId: previewRendererId,
        absolutePath,
      } satisfies Omit<CodeViewerPreviewTab, 'file'>

      try {
        const file = Result.unwrap(
          await rendererIpc.chat.readLocalAttachmentFile({ sessionId, path: absolutePath })
        )
        if (shouldFocus()) setOpenError(null)
        upsertContentTab(
          {
            ...baseTab,
            file: {
              path: file.path,
              label,
              size: file.size,
              mediaType: file.mediaType,
              data: file.data,
            },
          },
          { focus: shouldFocus() }
        )
      } catch (error) {
        // 读取失败（超大/不可读）按降级链落 preview 卡:提示 + 系统默认应用打开。
        if (shouldFocus()) setOpenError(null)
        upsertContentTab(
          { ...baseTab, file: null, loadError: AppError.from(error).message },
          { focus: shouldFocus() }
        )
      }
      return true
    }
  )

  const openLocalTextFile = useMemoizedFn(
    async (path: string, shouldFocus: () => boolean): Promise<boolean> => {
      try {
        const file = Result.unwrap(
          await rendererIpc.chat.readLocalAttachmentFile({ sessionId, path })
        )
        const content = new TextDecoder().decode(file.data.subarray(0, FileReadMaxChars * 4))
        const truncated =
          content.length > FileReadMaxChars || file.data.length > FileReadMaxChars * 4
        const visibleContent = content.slice(0, FileReadMaxChars)
        const binary =
          visibleContent.includes('\u0000') || /\uFFFD{4,}/u.test(visibleContent.slice(0, 4_000))
        if (shouldFocus()) setOpenError(null)
        upsertContentTab(
          {
            kind: 'file',
            id: `system-file:${platformCompatibility.normalizePathTextForComparison(path)}`,
            path,
            label: file.name || fileNameOfPath(path),
            content: binary ? '' : visibleContent,
            truncated,
            binary,
          },
          { focus: shouldFocus() }
        )
        return true
      } catch (error) {
        if (shouldFocus()) setOpenError({ path, message: AppError.from(error).message })
        return false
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
      } = {}
    ): Promise<boolean> => {
      const { projectRoot = workspaceRootPath } = options
      const version = isFalse(options.focus) ? null : ++focusVersion.current
      const shouldFocus = (): boolean => version === focusVersion.current
      const previewRenderer = resolveCodeViewerPreviewRenderer(path)
      if (previewRenderer)
        return openWorkspacePreviewFile(path, previewRenderer.id, projectRoot, shouldFocus)
      if (!projectRoot) return openLocalTextFile(path, shouldFocus)

      const readKey = `${projectRoot}:${path}`
      const readVersion = (fileReadVersions.current.get(readKey) ?? 0) + 1
      fileReadVersions.current.set(readKey, readVersion)
      try {
        const file = Result.unwrap(
          await rendererIpc.project.readProjectFile({
            sessionId,
            projectRoot,
            path,
            maxChars: FileReadMaxChars,
          })
        )
        if (fileReadVersions.current.get(readKey) !== readVersion) return false
        if (shouldFocus()) setOpenError(null)
        upsertContentTab(
          {
            kind: 'file',
            id: `file:${projectRoot}:${file.path}`,
            path: file.path,
            label: fileNameOfPath(file.path),
            content: file.content,
            truncated: file.truncated,
            focusLine: options.focusLine,
            projectRoot,
            diskContent: file.content,
            revision: file.revision,
          },
          { focus: shouldFocus(), existingOnly: options.existingOnly }
        )
        return true
      } catch (error) {
        if (fileReadVersions.current.get(readKey) !== readVersion) return false
        if (shouldFocus()) setOpenError({ path, message: AppError.from(error).message })
        return false
      }
    }
  )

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

  const reviewFileChangeEntries = useMemoizedFn(
    async (entries: readonly FileChangeSummaryListEntry[]): Promise<void> => {
      if (isEmpty(entries)) return

      const diffTabs = entries
        .map((entry) => buildDiffTabFromEntry(entry))
        .filter((tab): tab is CodeViewerDiffTab => !!tab)

      if (isEmpty(diffTabs)) {
        // 没有可用预览快照时退化为打开首个文件的当前内容。
        const firstEntry = entries[0]
        if (firstEntry) await openFileChangeEntry(firstEntry)
        return
      }

      diffTabs.forEach((tab, index) => {
        upsertContentTab(tab, { focus: index === 0 })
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
    if (!requestedReviewFileChangeEntries?.length) return

    void reviewFileChangeEntries(requestedReviewFileChangeEntries).finally(() =>
      onRequestedReviewFileChangesConsumed?.()
    )
  }, [
    onRequestedReviewFileChangesConsumed,
    requestedReviewFileChangeEntries,
    reviewFileChangeEntries,
  ])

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
      if (path && path !== '.') void openWorkspaceFile(path, { projectRoot })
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
            selectedPath={selectedTreePath}
            gitDecorations={gitDecorations}
            refreshKey={filesChangedCount}
            onOpenFile={(path, options) => {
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
        <CodeViewerTabBar
          contentTabs={contentTabs}
          activeContentTabId={activeAuxiliaryTab ? null : activeContentTabId}
          auxiliaryTabs={auxiliaryTabs}
          onSelectContentTab={selectContentTab}
          onCloseContentTab={closeContentTab}
        />
        {!!openError && (
          <div className={styles.openErrorBanner}>
            <Text tone="secondary">
              {t('codeViewer.openFailed', { path: openError.path })} {openError.message}
            </Text>
          </div>
        )}
        <div className={styles.viewerContent}>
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
          {activeAuxiliaryTab ? (
            activeAuxiliaryTab.content
          ) : activeContentTab ? (
            activeContentTab.kind === 'file' && activeContentTab.binary ? (
              <div className={styles.viewerEmpty}>
                <FileTypeIcon fileName={activeContentTab.label} size={24} />
                <Text>{activeContentTab.label}</Text>
                <Text tone="secondary">{t('codeViewer.binaryPreviewUnsupported')}</Text>
              </div>
            ) : activeContentTab.kind === 'file' ? (
              <div className={styles.codePaneHost}>
                {!!activeContentTab.projectRoot &&
                  !activeContentTab.virtual &&
                  !activeContentTab.truncated && (
                    <div className={styles.fileToolbar}>
                      <span>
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
                  focusLine={activeContentTab.focusLine}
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

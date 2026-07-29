/**
 * 项目工作区舞台：轻量代码查看侧边栏（desktop 项目区终形）。
 *
 * 只有文件树 + 只读代码查看 + 轻量 diff + 预览拓展面,纯读项目 IPC 四通道
 * （列目录 / 读文件 / 文件名搜索 / 内容搜索）+ workspace git 摘要;
 * 预览拓展面（office 等二进制内嵌预览）走 System_ReadLocalAttachmentFile 拿字节,
 * 降级链兜底 System_OpenPath 系统默认应用打开。
 * 禁止 import @velaros-ai/workbench——IDE 能力（编辑/补全/格式化/运行/问题面）全部归独立产品。
 */
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from 'react'
import { FileCodeIcon } from '@phosphor-icons/react'
import { isEmpty, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import { systemPlatformCompatibility as platformCompatibility } from '@velaros-ai/system-tools/platform-compatibility'
import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import { Text } from '@velaros-ai/ui/primitives/display/Text'

import type { SystemFileChangePreviewResult } from '@velaros/ipc'

import { useLatest, useMemoizedFn } from '@hooks/generic'
import { useWorkspaceFilesChangedRefresh } from '@hooks/workspace/useWorkspaceFilesChangedRefresh'
import {
  type ChatWorkspaceStageFileActions,
  EmptyChatWorkspaceStageFileActions,
} from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import type { ChatWorkspaceStageSessionChangeEntry } from '@/features/chat/surfaces/chatWorkspaceStageSessionChanges'
import { CodeViewerCodePane } from '@/features/codeViewer/CodeViewerCodePane'
import { CodeViewerDiffPane } from '@/features/codeViewer/CodeViewerDiffPane'
import { CodeViewerFileTree } from '@/features/codeViewer/CodeViewerFileTree'
import {
  fileNameOfPath,
  normalizeWorkspaceRootPath,
  resolveWorkspaceRelativePath,
} from '@/features/codeViewer/codeViewerPaths'
import { CodeViewerPreviewPane } from '@/features/codeViewer/CodeViewerPreviewPane'
import { CodeViewerPreviewRendererRegistry } from '@/features/codeViewer/codeViewerPreviewRegistry'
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
import { registerDesktopCodeViewerPreviewRenderers } from '@/features/codeViewer/renderers'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import chatStyles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'
import styles from '@/styles/features/codeViewer/CodeViewer.module.css'

const FileReadMaxChars = 1_500_000

// 预览渲染器拓展面装配（office 等;注册表按 id 幂等,模块重复装载无副作用）。
registerDesktopCodeViewerPreviewRenderers()

interface ChatProjectWorkspaceStageProps {
  activeWorkspacePath?: LooseOptional<string>
  auxiliaryTabs?: CodeViewerAuxiliaryTab[]
  embeddedChrome: {
    filePanelWidth: number
    isFilePanelInline: boolean
    isFilePanelOpen: boolean
    onFilePanelResizePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
  }
  onFileActionsChange: (actions: ChatWorkspaceStageFileActions) => void
  onRequestedFileChangeConsumed?: () => void
  onRequestedReviewFileChangesConsumed?: () => void
  onRequestedWorkspacePathConsumed?: () => void
  onStageHasEditorTabsChange?: (hasTabs: boolean) => void
  onStageAuxiliaryTabsInactive?: () => void
  requestedFileChangeEntry?: LooseOptional<FileChangeSummaryListEntry>
  requestedReviewFileChangeEntries?: LooseOptional<FileChangeSummaryListEntry[]>
  requestedWorkspacePath?: LooseOptional<string>
  /** 会话改动清单投影;轻量查看器不再渲染改动侧栏,保留 props 面以稳住舞台契约。 */
  sessionChangeEntries: ChatWorkspaceStageSessionChangeEntry[]
  sessionId: string
  workspaceRootPath: string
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
  const previews: SystemFileChangePreviewResult[] = entry.previews ?? []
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

export function ChatProjectWorkspaceStage({
  activeWorkspacePath = null,
  auxiliaryTabs = [],
  embeddedChrome,
  onFileActionsChange,
  onRequestedFileChangeConsumed,
  onRequestedReviewFileChangesConsumed,
  onRequestedWorkspacePathConsumed,
  onStageHasEditorTabsChange,
  onStageAuxiliaryTabsInactive,
  requestedFileChangeEntry = null,
  requestedReviewFileChangeEntries = null,
  requestedWorkspacePath = null,
  // sessionChangeEntries 有意不消费：props 面契约保留,改动清单现由聊天 diff 卡承载。
  sessionId,
  workspaceRootPath,
}: ChatProjectWorkspaceStageProps): ReactElement {
  const { t } = useI18n()
  const [contentTabs, setContentTabs] = useState<CodeViewerContentTab[]>([])
  const [activeContentTabId, setActiveContentTabId] = useState<Nullable<string>>(null)
  const [openError, setOpenError] = useState<Nullable<StageOpenError>>(null)
  const [gitDecorations, setGitDecorations] = useState<CodeViewerGitDecorations>(
    EMPTY_CODE_VIEWER_GIT_DECORATIONS
  )
  const [filesChangedCount, setFilesChangedCount] = useState(0)
  const lastAutoOpenedPathRef = useRef<Nullable<string>>(null)
  const contentTabsLatest = useLatest(contentTabs)
  const activeContentTabIdLatest = useLatest(activeContentTabId)

  const activeAuxiliaryTab = toNullable(auxiliaryTabs.find((tab) => tab.active))
  const activeContentTab = activeAuxiliaryTab
    ? null
    : toNullable(contentTabs.find((tab) => tab.id === activeContentTabId))

  const upsertContentTab = useMemoizedFn(
    (tab: CodeViewerContentTab, options: { focus?: boolean } = {}): void => {
      const focus = options.focus !== false
      setContentTabs((current) => {
        const existingIndex = current.findIndex((item) => item.id === tab.id)
        if (existingIndex < 0) return [...current, tab]

        const next = [...current]
        next[existingIndex] = tab
        return next
      })
      if (focus) {
        setActiveContentTabId(tab.id)
        onStageAuxiliaryTabsInactive?.()
      }
    }
  )

  const closeContentTab = useMemoizedFn((tabId: string): void => {
    const current = contentTabsLatest.current
    const closedIndex = current.findIndex((tab) => tab.id === tabId)
    const remaining = current.filter((tab) => tab.id !== tabId)
    setContentTabs(remaining)

    if (activeContentTabIdLatest.current !== tabId) return

    const neighbor = remaining[Math.min(Math.max(closedIndex, 0), remaining.length - 1)] ?? null
    setActiveContentTabId(neighbor ? neighbor.id : null)
  })

  const selectContentTab = useMemoizedFn((tabId: string): void => {
    setActiveContentTabId(tabId)
    onStageAuxiliaryTabsInactive?.()
  })

  /** 注册表命中的二进制预览文件：走附件读取通道拿字节,读取失败也建 preview 选项卡（降级卡外开）。 */
  const openWorkspacePreviewFile = useMemoizedFn(
    async (
      path: string,
      previewRendererId: string,
      options: { focus?: boolean; projectRoot?: string } = {}
    ): Promise<boolean> => {
      const projectRoot = options.projectRoot ?? workspaceRootPath
      const absolutePath = platformCompatibility.joinPathText(projectRoot, path)
      const label = fileNameOfPath(path)
      const baseTab = {
        kind: 'preview',
        id: `binary-preview:${projectRoot}:${path}`,
        path,
        label,
        rendererId: previewRendererId,
        absolutePath,
      } satisfies Omit<CodeViewerPreviewTab, 'file'>

      try {
        const file = Result.unwrap(
          await rendererIpc.chat.readLocalAttachmentFile({ sessionId, path: absolutePath })
        )
        setOpenError(null)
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
          { focus: options.focus }
        )
      } catch (error) {
        // 读取失败（超大/不可读）按降级链落 preview 卡:提示 + 系统默认应用打开。
        setOpenError(null)
        upsertContentTab(
          { ...baseTab, file: null, loadError: AppError.from(error).message },
          { focus: options.focus }
        )
      }
      return true
    }
  )

  const openWorkspaceFile = useMemoizedFn(
    async (
      path: string,
      options: { focus?: boolean; focusLine?: number; projectRoot?: string } = {}
    ): Promise<boolean> => {
      const projectRoot = options.projectRoot ?? workspaceRootPath
      const previewRenderer = CodeViewerPreviewRendererRegistry.resolve(path)
      if (previewRenderer)
        return openWorkspacePreviewFile(path, previewRenderer.id, {
          focus: options.focus,
          projectRoot,
        })

      try {
        const file = Result.unwrap(
          await rendererIpc.workspace.readProjectFile({
            sessionId,
            projectRoot,
            path,
            maxChars: FileReadMaxChars,
          })
        )
        setOpenError(null)
        upsertContentTab(
          {
            kind: 'file',
            id: `file:${projectRoot}:${file.path}`,
            path: file.path,
            label: fileNameOfPath(file.path),
            content: file.content,
            truncated: file.truncated,
            focusLine: options.focusLine,
          },
          { focus: options.focus }
        )
        return true
      } catch (error) {
        setOpenError({ path, message: AppError.from(error).message })
        return false
      }
    }
  )

  const openWorkspacePath = useMemoizedFn(
    async (path: string, options: { quiet?: boolean } = {}): Promise<void> => {
      const relativePath = resolveWorkspaceRelativePath(path, workspaceRootPath)
      if (!relativePath || relativePath === '.') return

      await openWorkspaceFile(relativePath, { focus: !options.quiet })
    }
  )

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
    onFileActionsChange({
      onOpenFileChange: openFileChangeEntry,
      onOpenWorkspacePath: openWorkspacePath,
      onReviewFileChanges: reviewFileChangeEntries,
    })

    return () => {
      onFileActionsChange(EmptyChatWorkspaceStageFileActions)
    }
  }, [onFileActionsChange, openFileChangeEntry, openWorkspacePath, reviewFileChangeEntries])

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
    const path = activeWorkspacePath?.trim()
    if (!path || !workspaceRootPath) return

    const autoOpenKey = `${workspaceRootPath}:${path}`
    const requestedPath = requestedWorkspacePath?.trim()
    const consumeRequestedPath = requestedPath === path ? onRequestedWorkspacePathConsumed : null
    if (lastAutoOpenedPathRef.current === autoOpenKey) {
      consumeRequestedPath?.()
      return
    }
    lastAutoOpenedPathRef.current = autoOpenKey

    void openWorkspacePath(path, { quiet: requestedPath !== path }).then(() =>
      consumeRequestedPath?.()
    )
  }, [
    activeWorkspacePath,
    onRequestedWorkspacePathConsumed,
    openWorkspacePath,
    requestedWorkspacePath,
    workspaceRootPath,
  ])

  const hasEditorTabs =
    !isEmpty(contentTabs) ||
    !isEmpty(auxiliaryTabs) ||
    !!activeWorkspacePath?.trim() ||
    !!requestedFileChangeEntry ||
    !!requestedReviewFileChangeEntries?.length

  useEffect(() => {
    onStageHasEditorTabsChange?.(hasEditorTabs)
  }, [hasEditorTabs, onStageHasEditorTabsChange])

  useWorkspaceFilesChangedRefresh({
    sessionId,
    rootPath: workspaceRootPath,
    onChanged: () => {
      setFilesChangedCount((count) => count + 1)
    },
  })

  // git 装饰走 workspace git 后端（System_GetWorkspaceGitSummaryAtPath）。
  useEffect(() => {
    if (!sessionId || !workspaceRootPath) return

    let cancelled = false
    void (async () => {
      try {
        const summary = Result.unwrap(
          await rendererIpc.workspace.getWorkspaceGitSummaryAtPath(sessionId, workspaceRootPath)
        )
        if (cancelled) return

        const nextDecorations = new Map<string, CodeViewerGitStatusKind>()
        for (const entry of summary.status?.entries ?? []) {
          nextDecorations.set(
            entry.path,
            resolveGitStatusKind(entry.indexStatus, entry.workTreeStatus)
          )
        }
        setGitDecorations(nextDecorations)
      } catch {
        // arch-guard:silent-catch-ok git 装饰是尽力而为的视觉增强，失败清空装饰即可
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

    const activeTab = contentTabsLatest.current.find(
      (tab) => tab.id === activeContentTabIdLatest.current
    )
    if (!activeTab || activeTab.kind !== 'file' || activeTab.virtual) return

    void openWorkspaceFile(activeTab.path, { focus: false })
  }, [activeContentTabIdLatest, contentTabsLatest, filesChangedCount, openWorkspaceFile])

  const selectedTreePath =
    activeContentTab?.kind === 'file' && !activeContentTab.virtual
      ? activeContentTab.path
      : activeContentTab?.kind === 'preview'
        ? activeContentTab.path
        : null

  return (
    <div
      className={`${chatStyles.embeddedProjectViewer} ${styles.viewerShell}`}
      data-file-panel-open={embeddedChrome.isFilePanelOpen}
      data-file-panel-inline={embeddedChrome.isFilePanelInline}
      style={
        { '--code-viewer-file-pane-width': `${embeddedChrome.filePanelWidth}px` } as CSSProperties
      }
    >
      <aside className={styles.viewerFilePane}>
        <CodeViewerFileTree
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
      {embeddedChrome.isFilePanelOpen && (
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
          {activeAuxiliaryTab ? (
            activeAuxiliaryTab.content
          ) : activeContentTab ? (
            activeContentTab.kind === 'file' ? (
              <div className={styles.codePaneHost}>
                {activeContentTab.truncated && (
                  <div className={styles.truncatedNotice}>{t('codeViewer.truncatedNotice')}</div>
                )}
                {activeContentTab.virtual && (
                  <div className={styles.truncatedNotice}>
                    {t('codeViewer.previewSnapshotNotice')}
                  </div>
                )}
                <CodeViewerCodePane
                  content={activeContentTab.content}
                  path={activeContentTab.path}
                  focusLine={activeContentTab.focusLine}
                />
              </div>
            ) : activeContentTab.kind === 'preview' ? (
              <CodeViewerPreviewPane
                tab={activeContentTab}
                onOpenExternally={() => {
                  void rendererIpc.workspace.openPath(sessionId, activeContentTab.absolutePath)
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

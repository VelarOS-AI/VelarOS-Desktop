import { type ReactElement, useMemo, useState } from 'react'
import {
  ArchiveIcon,
  ChatCircleTextIcon,
  CodeIcon,
  FolderSimpleIcon,
  MagnifyingGlassIcon,
  SpinnerGapIcon,
  TrashIcon,
} from '@phosphor-icons/react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Input } from '@velaros/ui/primitives/forms/Input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros/ui/primitives/overlays/Dialog'

import { ChromeBrowserIcon } from '@components/brand'
import { WORKSPACE_SPACE_ORDER } from '@components/business/workspace/workspaceSpaceDescriptors'
import { useChatSessionList } from '@hooks/chat/runtime/hooks/useChat'
import type { SidebarFolderGroup } from '@hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import {
  dispatchOnboardingSidebarDemoFolderRestored,
  readOnboardingSidebarDemoFolderId,
} from '@utils/onboarding/onboardingInteractionEvents'

import styles from './ArchivePage.module.css'

/**
 * 归档来源是一等分区维度：「对话」（聊天文件夹）与「工作台」（workbench 私有会话）分开成块，
 * 不再按项目根混列。工作台块内部才按项目分组；对话块按归档时间平铺，工作区位置只作徽章。
 */
type ArchiveFolderSource = 'chat' | 'workbench'

interface ArchivedFolderView {
  group: SidebarFolderGroup
  source: ArchiveFolderSource
  memberSpaces: WorkspaceSpaceKind[]
  browserSiteHost: Nullable<string>
  projectRoot: Nullable<string>
  projectName: Nullable<string>
  title: string
}

interface WorkbenchProjectGroup {
  key: string
  label: string
  folders: ArchivedFolderView[]
}

function basename(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/\/$/, '')
  return normalized.split('/').at(-1) ?? normalized
}

function resolveFolderSource(group: SidebarFolderGroup): ArchiveFolderSource {
  if (group.surfaceScope?.surface === 'workbench') return 'workbench'
  return 'chat'
}

function resolveProjectRoot(group: SidebarFolderGroup): Nullable<string> {
  return toNullable(
    group.surfaceScope?.projectRoot ??
      group.members.find(
        (member) => member.workspaceSpace === WorkspaceSpaceKind.Project && member.workspaceRoot
      )?.workspaceRoot
  )
}

function resolveBrowserSiteHost(group: SidebarFolderGroup): Nullable<string> {
  const siteUrl = group.members.find((member) => member.browserSiteUrl)?.browserSiteUrl
  if (!siteUrl) return null
  try {
    return new URL(siteUrl).host
  } catch {
    return siteUrl
  }
}

export default function ArchivePage(): ReactElement {
  const { locale, t, tLatest, messageLatest } = useStableGlobalMessageTranslate()
  const {
    archivedFolderGroups,
    deleteSession,
    deletingSessionId,
    selectSession,
    unarchiveSession,
  } = useChatSessionList()
  const [query, setQuery] = useState('')
  const [pendingDelete, setPendingDelete] = useState<Nullable<ArchivedFolderView>>(null)

  const archivedFolders = useMemo<ArchivedFolderView[]>(
    () =>
      archivedFolderGroups
        .map((group) => {
          const projectRoot = resolveProjectRoot(group)
          return {
            group,
            source: resolveFolderSource(group),
            memberSpaces: WORKSPACE_SPACE_ORDER.filter((space) =>
              group.members.some((member) => member.workspaceSpace === space)
            ),
            browserSiteHost: resolveBrowserSiteHost(group),
            projectRoot,
            projectName: projectRoot ? basename(projectRoot) : null,
            title: group.title.trim() || group.folderTitle.trim() || t('sidebar.newChat'),
          }
        })
        .sort((left, right) => (right.group.archivedAt ?? 0) - (left.group.archivedAt ?? 0)),
    [archivedFolderGroups, t]
  )

  const matchedFolders = useMemo<ArchivedFolderView[]>(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase(locale)
    if (!normalizedQuery) return archivedFolders
    return archivedFolders.filter((folder) => {
      const searchable = [
        folder.title,
        folder.group.folderTitle,
        folder.projectName ?? '',
        ...folder.group.members.flatMap((member) => [
          member.workspaceTitle,
          member.workspaceRoot ?? '',
          member.browserSiteUrl ?? '',
        ]),
      ]
        .join('\n')
        .toLocaleLowerCase(locale)
      return searchable.includes(normalizedQuery)
    })
  }, [archivedFolders, locale, query])

  const chatFolders = useMemo(
    () => matchedFolders.filter((folder) => folder.source === 'chat'),
    [matchedFolders]
  )

  const workbenchProjectGroups = useMemo<WorkbenchProjectGroup[]>(() => {
    const byProject = new Map<string, WorkbenchProjectGroup>()
    for (const folder of matchedFolders) {
      if (folder.source !== 'workbench') continue
      const key = folder.projectRoot ?? 'unknown'
      const group = byProject.get(key) ?? {
        key,
        label: folder.projectName
          ? t('archive.projectSection', { name: folder.projectName })
          : t('archive.unknownProject'),
        folders: [],
      }
      group.folders.push(folder)
      byProject.set(key, group)
    }
    return [...byProject.values()].sort(
      (left, right) =>
        (right.folders[0]?.group.archivedAt ?? 0) - (left.folders[0]?.group.archivedAt ?? 0)
    )
  }, [matchedFolders, t])

  const workbenchFolderCount = workbenchProjectGroups.reduce(
    (count, group) => count + group.folders.length,
    0
  )

  const formatArchivedAt = (value: Nullable<number>): string => {
    if (!isPresent(value)) return ''
    const sameYear = new Date(value).getFullYear() === new Date().getFullYear()
    return new Intl.DateTimeFormat(
      locale,
      sameYear ? { month: 'long', day: 'numeric' } : { year: 'numeric', month: 'long', day: 'numeric' }
    ).format(value)
  }

  const spaceChipLabel = (space: WorkspaceSpaceKind): string => {
    switch (space) {
      case WorkspaceSpaceKind.System:
        return t('archive.spaceSystem')
      case WorkspaceSpaceKind.Project:
        return t('archive.spaceProject')
      case WorkspaceSpaceKind.Browser:
        return t('archive.spaceBrowser')
    }
  }

  const resolveRowIcon = (folder: ArchivedFolderView): ReactElement => {
    if (folder.source === 'workbench') return <CodeIcon size={17} />
    const isBrowserOnly =
      folder.memberSpaces.length === 1 && folder.memberSpaces[0] === WorkspaceSpaceKind.Browser
    return isBrowserOnly ? <ChromeBrowserIcon size={17} /> : <ChatCircleTextIcon size={17} />
  }

  const showActionError = (
    error: unknown,
    titleKey: 'archive.deleteErrorTitle' | 'archive.restoreErrorTitle',
    fallbackKey: 'archive.deleteErrorFallback' | 'archive.restoreErrorFallback'
  ): void => {
    const appError = AppError.from(error)
    messageLatest.current.open({
      title: tLatest.current(titleKey),
      description: appError.message.trim() || tLatest.current(fallbackKey),
      tone: appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
      showClose: true,
    })
  }

  const restoreFolder = async (folder: ArchivedFolderView): Promise<void> => {
    try {
      const restoreAsOnboardingDemo =
        folder.group.folderId === readOnboardingSidebarDemoFolderId() &&
        document.documentElement.dataset.tourStep === 'archive-demo-restore'
      await unarchiveSession(folder.group.folderId)
      if (restoreAsOnboardingDemo) {
        selectSession(folder.group.folderId, folder.group.members[0]?.memberSessionId)
        dispatchOnboardingSidebarDemoFolderRestored(folder.group.folderId)
      }
      // 工作台会话恢复后只在对应项目的工作台里可见，不进聊天侧边栏——明确告知去向。
      if (folder.source === 'workbench') {
        messageLatest.current.open({
          title: tLatest.current('archive.restoredToWorkbenchTitle'),
          description: tLatest.current('archive.restoredToWorkbenchDescription', {
            name: folder.projectName ?? folder.title,
          }),
          tone: 'success',
          showClose: true,
        })
      }
    } catch (error) {
      showActionError(error, 'archive.restoreErrorTitle', 'archive.restoreErrorFallback')
    }
  }

  const permanentlyDeleteFolder = async (): Promise<void> => {
    const target = pendingDelete
    if (!target) return
    try {
      await deleteSession(target.group.folderId)
      setPendingDelete(null)
    } catch (error) {
      showActionError(error, 'archive.deleteErrorTitle', 'archive.deleteErrorFallback')
    }
  }

  const renderSessionRow = (folder: ArchivedFolderView, showMetaLine: boolean): ReactElement => {
    const pending = deletingSessionId === folder.group.folderId
    const isOnboardingDemoFolder =
      folder.group.folderId === readOnboardingSidebarDemoFolderId()
    const hasMetaLine =
      showMetaLine &&
      (!folder.memberSpaces.isEmpty || !!folder.browserSiteHost || !!folder.projectName)
    return (
      <article
        key={folder.group.folderId}
        className={styles.sessionRow}
        data-tour-id={isOnboardingDemoFolder ? 'archive-demo-session' : undefined}
      >
        <span
          className={
            folder.source === 'workbench'
              ? `${styles.rowIcon} ${styles.rowIconAccent}`
              : styles.rowIcon
          }
        >
          {resolveRowIcon(folder)}
        </span>
        <div className={styles.sessionMeta}>
          <h3>{folder.title}</h3>
          {hasMetaLine && (
            <div className={styles.metaLine}>
              {folder.memberSpaces.map((space) => (
                <span key={space} className={styles.chip}>
                  {spaceChipLabel(space)}
                </span>
              ))}
              {folder.projectName && (
                <span className={styles.hostText}>{folder.projectName}</span>
              )}
              {folder.browserSiteHost && (
                <span className={styles.hostText}>{folder.browserSiteHost}</span>
              )}
            </div>
          )}
        </div>
        <div className={styles.sessionActions}>
          <Button
            variant="secondary"
            size="sm"
            className={styles.restoreButton}
            data-tour-id={isOnboardingDemoFolder ? 'archive-demo-restore' : undefined}
            disabled={isPresent(deletingSessionId)}
            onClick={() => void restoreFolder(folder)}
          >
            {pending && <SpinnerGapIcon size={14} className={styles.spinIcon} />}
            {t(pending ? 'archive.restoring' : 'archive.restore')}
          </Button>
          <IconButton
            label={t('archive.deletePermanently')}
            size="icon-sm"
            variant="destructiveGhost"
            className={styles.deleteButton}
            disabled={isPresent(deletingSessionId)}
            onClick={() => setPendingDelete(folder)}
          >
            <TrashIcon size={16} />
          </IconButton>
        </div>
        <time
          className={styles.rowDate}
          dateTime={new Date(folder.group.archivedAt ?? 0).toISOString()}
        >
          {formatArchivedAt(folder.group.archivedAt)}
        </time>
      </article>
    )
  }

  const hasQuery = !!query.trim()

  return (
    <main className={styles.root}>
      <div className={styles.content}>
        <header className={styles.header}>
          <div>
            <h1>{t('archive.title')}</h1>
            <p>{t('archive.subtitle')}</p>
          </div>
        </header>

        {!archivedFolders.isEmpty && (
          <div className={styles.toolbar}>
            <label className={styles.searchField}>
              <MagnifyingGlassIcon size={17} aria-hidden="true" />
              <Input
                value={query}
                variant="ghost"
                placeholder={t('archive.searchPlaceholder')}
                aria-label={t('archive.searchPlaceholder')}
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
            </label>
          </div>
        )}

        {matchedFolders.isEmpty ? (
          <section className={styles.emptyState}>
            <span className={styles.emptyIcon}>
              <ArchiveIcon size={22} />
            </span>
            <h2>{t(hasQuery ? 'archive.noResultsTitle' : 'archive.emptyTitle')}</h2>
            <p>{t(hasQuery ? 'archive.noResultsDescription' : 'archive.emptyDescription')}</p>
          </section>
        ) : (
          <div className={styles.sections}>
            {!chatFolders.isEmpty && (
              <section className={styles.section}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionTitle}>
                    <ChatCircleTextIcon size={16} />
                    <h2>{t('archive.sectionChat')}</h2>
                  </div>
                  <span>{t('archive.sessionCount', { count: chatFolders.length })}</span>
                </div>
                <div className={styles.sessionCard}>
                  {chatFolders.map((folder) => renderSessionRow(folder, true))}
                </div>
              </section>
            )}
            {!workbenchProjectGroups.isEmpty && (
              <section className={styles.section}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionTitle}>
                    <CodeIcon size={16} />
                    <h2>{t('archive.sectionWorkbench')}</h2>
                  </div>
                  <span>{t('archive.sessionCount', { count: workbenchFolderCount })}</span>
                </div>
                <div className={styles.subsections}>
                  {workbenchProjectGroups.map((group) => (
                    <div key={group.key} className={styles.subsection}>
                      <div className={styles.subsectionHeader}>
                        <FolderSimpleIcon size={14} />
                        <h3>{group.label}</h3>
                      </div>
                      <div className={styles.sessionCard}>
                        {group.folders.map((folder) => renderSessionRow(folder, false))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      <Dialog
        open={!!pendingDelete}
        onOpenChange={(open) => {
          if (!open && !isPresent(deletingSessionId)) setPendingDelete(null)
        }}
      >
        <DialogContent className="velar-confirm-dialog" showClose={!isPresent(deletingSessionId)}>
          <DialogHeader>
            <DialogTitle>
              {t('archive.deleteDialogTitle', { title: pendingDelete?.title ?? '' })}
            </DialogTitle>
            <DialogDescription>{t('archive.deleteDialogDescription')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={isPresent(deletingSessionId)}
              onClick={() => setPendingDelete(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={isPresent(deletingSessionId)}
              onClick={() => void permanentlyDeleteFolder()}
            >
              {isPresent(deletingSessionId) && (
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
              )}
              {t('archive.deleteConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  )
}

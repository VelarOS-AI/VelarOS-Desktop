import { type ReactElement, useMemo, useState } from 'react'
import {
  ArchiveIcon,
  CaretRightIcon,
  FolderSimpleIcon,
  MagnifyingGlassIcon,
  SpinnerGapIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import { isEmpty,isPresent } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  getWorkspaceSpaceBinding,
  isRootBoundSpace,
} from '@components/business/workspace/workspaceSpaceDescriptors'
import { WorkspaceSpaceIcon } from '@components/business/workspace/WorkspaceSpaceIcon'
import { useChatSessionList } from '@hooks/chat/runtime/hooks/useChat'
import type { ChatSessionListItem } from '@hooks/chat/runtime/hooks/useChat/chatContext'
import type { SidebarFolderGroup } from '@hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import {
  dispatchOnboardingSidebarDemoFolderRestored,
  readOnboardingSidebarDemoFolderId,
} from '@utils/onboarding/onboardingInteractionEvents'

import styles from './ArchivePage.module.css'

/**
 * 归档区的两个 section 对应**两条正交的轴**，不再合并渲染。
 *
 * - `folder`：整条对话被归档（`folder.archivedAt`）。可做的事只有「整条恢复 / 整条删除」，
 *   成员行是只读预览——单独恢复一个成员不该、也不再会改写整条对话的归档语义。
 * - `member`：对话本身还活着，只是其中某几个工作区被单独归档（`folder.archivedMembers`）。
 *   可做的事只有「按成员恢复 / 按成员删除」。
 *
 * 合并成一个 section 的旧版让人分不清自己看的是哪一类，而两类能做的操作根本不同。
 */
type ArchiveAxis = 'folder' | 'member'

interface ArchivedFolderView {
  group: SidebarFolderGroup
  axis: ArchiveAxis
  members: ArchivedFolderMemberView[]
  projectName: Nullable<string>
  title: string
  archivedAt: number
}

interface ArchivedFolderMemberView {
  member: ChatSessionListItem
  archivedAt: number
}

type PendingDelete =
  | { kind: 'folder'; folder: ArchivedFolderView }
  | { kind: 'workspace'; member: ChatSessionListItem }

function basename(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/\/$/, '')
  return normalized.split('/').at(-1) ?? normalized
}

function resolveAllMembers(group: SidebarFolderGroup): ChatSessionListItem[] {
  const byId = new Map<string, ChatSessionListItem>()
  for (const member of group.members) byId.set(member.memberSessionId, member)
  for (const entry of group.archivedMembers) {
    byId.set(entry.member.memberSessionId, entry.member)
  }
  return [...byId.values()].sort((left, right) => left.createdAt - right.createdAt)
}

function resolveProjectName(
  group: SidebarFolderGroup,
  members: readonly ChatSessionListItem[]
): Nullable<string> {
  const projectRoot = members.find(
    (member) => isRootBoundSpace(member.workspaceSpace) && !!member.workspaceRoot
  )?.workspaceRoot
  return projectRoot ? basename(projectRoot) : null
}

function resolveBrowserHost(member: ChatSessionListItem): Nullable<string> {
  if (!member.browserSiteUrl) return null
  try {
    return new URL(member.browserSiteUrl).host
  } catch {
    // arch-guard:silent-catch-ok URL 解析失败退回原文显示
    return member.browserSiteUrl
  }
}

export default function ArchivePage(): ReactElement {
  const { locale, t, tLatest, messageLatest } = useStableGlobalMessageTranslate()
  const {
    archivedFolderGroups,
    archivedWorkspaceGroups,
    deleteSession,
    deleteWorkspace,
    deletingSessionId,
    selectSession,
    unarchiveSession,
    unarchiveWorkspace,
  } = useChatSessionList()
  const [query, setQuery] = useState('')
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(() => new Set())
  const [pendingDelete, setPendingDelete] = useState<Nullable<PendingDelete>>(null)

  const buildFolderView = useMemo(
    () =>
      (group: SidebarFolderGroup, axis: ArchiveAxis): ArchivedFolderView => {
        // folder 轴列全部成员（整条对话都归档了，成员只是预览）；member 轴只列被单独归档的那几个。
        const visibleMembers =
          axis === 'folder' ? resolveAllMembers(group) : group.archivedMembers.map((e) => e.member)
        const memberArchivedAtById = new Map(
          group.archivedMembers.map((entry) => [entry.member.memberSessionId, entry.archivedAt])
        )
        const members = visibleMembers.map((member): ArchivedFolderMemberView => ({
          member,
          archivedAt:
            memberArchivedAtById.get(member.memberSessionId) ??
            group.archivedAt ??
            group.updatedAt,
        }))
        return {
          group,
          axis,
          members,
          projectName: resolveProjectName(group, visibleMembers),
          title: group.folderTitle.trim() || group.title.trim() || t('sidebar.newChat'),
          archivedAt:
            axis === 'folder'
              ? (group.archivedAt ?? group.updatedAt)
              : Math.max(...members.map((entry) => entry.archivedAt)),
        }
      },
    [t]
  )

  const archivedFolders = useMemo<ArchivedFolderView[]>(
    () =>
      archivedFolderGroups
        .map((group) => buildFolderView(group, 'folder'))
        .sort((left, right) => right.archivedAt - left.archivedAt),
    [archivedFolderGroups, buildFolderView]
  )
  const archivedWorkspaces = useMemo<ArchivedFolderView[]>(
    () =>
      archivedWorkspaceGroups
        .map((group) => buildFolderView(group, 'member'))
        .sort((left, right) => right.archivedAt - left.archivedAt),
    [archivedWorkspaceGroups, buildFolderView]
  )

  const normalizedQuery = query.trim().toLocaleLowerCase(locale)
  const matchFolders = useMemo(
    () =>
      (views: readonly ArchivedFolderView[]): ArchivedFolderView[] => {
        if (!normalizedQuery) return [...views]
        return views.filter((folder) =>
          [
            folder.title,
            folder.group.folderTitle,
            folder.projectName ?? '',
            ...folder.members.flatMap(({ member }) => [
              member.workspaceTitle,
              member.workspaceRoot ?? '',
              member.browserSiteUrl ?? '',
            ]),
          ]
            .join('\n')
            .toLocaleLowerCase(locale)
            .includes(normalizedQuery)
        )
      },
    [locale, normalizedQuery]
  )
  const matchedFolders = useMemo(
    () => matchFolders(archivedFolders),
    [archivedFolders, matchFolders]
  )
  const matchedWorkspaces = useMemo(
    () => matchFolders(archivedWorkspaces),
    [archivedWorkspaces, matchFolders]
  )

  const formatArchivedAt = (value: Nullable<number>): string => {
    if (!isPresent(value)) return ''
    const sameYear = new Date(value).getFullYear() === new Date().getFullYear()
    return new Intl.DateTimeFormat(
      locale,
      sameYear
        ? { month: 'long', day: 'numeric' }
        : { year: 'numeric', month: 'long', day: 'numeric' }
    ).format(value)
  }

  // 归档页的空间措辞变体按绑定语义查表（宪章 §2），不再按枚举硬分派。
  const spaceLabel = (space: WorkspaceSpaceKind): string => {
    switch (getWorkspaceSpaceBinding(space)) {
      case 'none':
        return t('archive.spaceSystem')
      case 'root':
        return t('archive.spaceProject')
      case 'site':
        return t('archive.spaceBrowser')
    }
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
        selectSession(folder.group.folderId, folder.members[0]?.member.memberSessionId)
        dispatchOnboardingSidebarDemoFolderRestored(folder.group.folderId)
      }
    } catch (error) {
      showActionError(error, 'archive.restoreErrorTitle', 'archive.restoreErrorFallback')
    }
  }

  const restoreWorkspaceFromFolder = async (
    folder: ArchivedFolderView,
    member: ChatSessionListItem
  ): Promise<void> => {
    try {
      await unarchiveWorkspace(member.memberSessionId)
    } catch (error) {
      showActionError(error, 'archive.restoreErrorTitle', 'archive.restoreErrorFallback')
    }
  }

  const permanentlyDelete = async (): Promise<void> => {
    if (!pendingDelete) return
    try {
      if (pendingDelete.kind === 'folder') {
        await deleteSession(pendingDelete.folder.group.folderId)
      } else {
        await deleteWorkspace(pendingDelete.member.memberSessionId)
      }
      setPendingDelete(null)
    } catch (error) {
      showActionError(error, 'archive.deleteErrorTitle', 'archive.deleteErrorFallback')
    }
  }

  const toggleFolder = (folderId: string): void => {
    setExpandedFolderIds((current) => {
      const next = new Set(current)
      if (next.has(folderId)) next.delete(folderId)
      else next.add(folderId)
      return next
    })
  }

  const renderFolderDrawer = (folder: ArchivedFolderView): ReactElement => {
    const expanded = expandedFolderIds.has(folder.group.folderId)
    const pending = deletingSessionId === folder.group.folderId
    const isOnboardingDemoFolder = folder.group.folderId === readOnboardingSidebarDemoFolderId()
    return (
      <article
        key={folder.group.folderId}
        className={styles.folderDrawer}
        data-expanded={expanded}
        data-tour-id={isOnboardingDemoFolder ? 'archive-demo-session' : undefined}
      >
        <div className={styles.folderDrawerHeader}>
          <button
            type="button"
            className={styles.folderToggle}
            aria-expanded={expanded}
            onClick={() => toggleFolder(folder.group.folderId)}
          >
            <span className={styles.drawerCaret} data-expanded={expanded} aria-hidden="true">
              <CaretRightIcon size={14} weight="bold" />
            </span>
            <span className={styles.rowIcon}>
              <FolderSimpleIcon size={17} />
            </span>
            <span className={styles.sessionMeta}>
              <strong>{folder.title}</strong>
              <span className={styles.metaLine}>
                {folder.projectName && (
                  <span className={styles.hostText}>{folder.projectName}</span>
                )}
                <span className={styles.hostText}>
                  {t('archive.workspaceCount', { count: folder.members.length })}
                </span>
              </span>
            </span>
          </button>
          {/* folder 轴的操作只在 folder 轴出现；member 轴的卡片头部没有整条恢复/删除。 */}
          {folder.axis === 'folder' && (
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
                onClick={() => setPendingDelete({ kind: 'folder', folder })}
              >
                <TrashIcon size={16} />
              </IconButton>
            </div>
          )}
          <time className={styles.rowDate} dateTime={new Date(folder.archivedAt).toISOString()}>
            {formatArchivedAt(folder.archivedAt)}
          </time>
        </div>
        <div className={styles.folderDrawerBody} data-expanded={expanded} aria-hidden={!expanded}>
          <div className={styles.folderDrawerBodyInner}>
            {folder.members.map((entry) => (
              <div key={entry.member.memberSessionId} className={styles.workspacePreviewRow}>
                <span className={styles.workspaceIcon}>
                  <WorkspaceSpaceIcon space={entry.member.workspaceSpace} size={14} />
                </span>
                <span className={styles.workspacePreviewMeta}>
                  <strong>{entry.member.workspaceTitle}</strong>
                  <span>
                    {spaceLabel(entry.member.workspaceSpace)}
                    {entry.member.workspaceRoot ? ` · ${entry.member.workspaceRoot}` : ''}
                    {resolveBrowserHost(entry.member)
                      ? ` · ${resolveBrowserHost(entry.member)}`
                      : ''}
                  </span>
                </span>
                {/*
                  folder 轴里成员行是**只读预览**：这条对话整体归档，成员没有各自的归档记录，
                  「恢复」这一格无从落笔。旧版在这里放过一个恢复按钮，点下去会把整条对话的归档态
                  降解成 N 条成员归档且不可逆——正是本轮修掉的那件事。要它回来就点整条恢复。
                */}
                {folder.axis === 'member' && (
                  <div className={styles.workspacePreviewActions}>
                    <Button
                      variant="secondary"
                      size="sm"
                      className={styles.workspaceRestoreButton}
                      disabled={isPresent(deletingSessionId)}
                      onClick={() => void restoreWorkspaceFromFolder(folder, entry.member)}
                    >
                      {deletingSessionId === entry.member.memberSessionId && (
                        <SpinnerGapIcon size={14} className={styles.spinIcon} />
                      )}
                      {t(
                        deletingSessionId === entry.member.memberSessionId
                          ? 'archive.restoring'
                          : 'archive.restore'
                      )}
                    </Button>
                    <IconButton
                      label={t('archive.deletePermanently')}
                      size="icon-sm"
                      variant="destructiveGhost"
                      className={styles.deleteButton}
                      disabled={isPresent(deletingSessionId)}
                      onClick={() =>
                        setPendingDelete({ kind: 'workspace', member: entry.member })
                      }
                    >
                      <TrashIcon size={15} />
                    </IconButton>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </article>
    )
  }

  const hasArchives = !isEmpty(archivedFolders) || !isEmpty(archivedWorkspaces)
  const hasMatches = !isEmpty(matchedFolders) || !isEmpty(matchedWorkspaces)
  const hasQuery = !!query.trim()
  const pendingDeleteTitle = pendingDelete
    ? pendingDelete.kind === 'folder'
      ? pendingDelete.folder.title
      : pendingDelete.member.workspaceTitle
    : ''

  return (
    <main className={styles.root}>
      <div className={styles.content}>
        <header className={styles.header}>
          <div>
            <h1>{t('archive.title')}</h1>
            <p>{t('archive.subtitle')}</p>
          </div>
        </header>

        {hasArchives && (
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

        {!hasMatches ? (
          <section className={styles.emptyState}>
            <span className={styles.emptyIcon}>
              <ArchiveIcon size={22} />
            </span>
            <h2>{t(hasQuery ? 'archive.noResultsTitle' : 'archive.emptyTitle')}</h2>
            <p>{t(hasQuery ? 'archive.noResultsDescription' : 'archive.emptyDescription')}</p>
          </section>
        ) : (
          <div className={styles.sections}>
            {!isEmpty(matchedFolders) && (
              <section className={styles.section}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionTitle}>
                    <FolderSimpleIcon size={16} />
                    <h2>{t('archive.sectionFolders')}</h2>
                  </div>
                  <span>{t('archive.folderCount', { count: matchedFolders.length })}</span>
                </div>
                <div className={styles.sessionCard}>{matchedFolders.map(renderFolderDrawer)}</div>
              </section>
            )}
            {!isEmpty(matchedWorkspaces) && (
              <section className={styles.section}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionTitle}>
                    <ArchiveIcon size={16} />
                    <h2>{t('archive.sectionWorkspaces')}</h2>
                  </div>
                  <span>{t('archive.folderCount', { count: matchedWorkspaces.length })}</span>
                </div>
                <div className={styles.sessionCard}>
                  {matchedWorkspaces.map(renderFolderDrawer)}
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
              {t('archive.deleteDialogTitle', { title: pendingDeleteTitle })}
            </DialogTitle>
            <DialogDescription>
              {t(
                pendingDelete?.kind === 'workspace'
                  ? 'archive.deleteWorkspaceDialogDescription'
                  : 'archive.deleteDialogDescription'
              )}
            </DialogDescription>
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
              onClick={() => void permanentlyDelete()}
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

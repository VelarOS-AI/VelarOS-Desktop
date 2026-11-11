import { type ReactElement, useMemo, useState } from 'react'
import { ArchiveIcon } from '@phosphor-icons/react/dist/csr/Archive'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { SpinnerGapIcon } from '@phosphor-icons/react/dist/csr/SpinnerGap'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'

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
import { isEmpty, isPresent } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  getWorkspaceSpaceBinding,
  isRootBoundSpace,
} from '@/components/business/workspace/workspaceSpaceDescriptors'
import { WorkspaceSpaceIcon } from '@/components/business/workspace/WorkspaceSpaceIcon'
import { useChatSessionList } from '@/hooks/chat/runtime/hooks/useChat'
import type { ChatSessionListItem } from '@/hooks/chat/runtime/hooks/useChat/chatContext'
import type { SidebarFolderGroup } from '@/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'

import styles from '@/styles/pages/ArchivePage.module.css'

/**
 * 归档区的两个 section 对应**两条正交的轴**，不再合并渲染。
 *
 * - `folder`：整条对话被归档（`folder.archivedAt`）。卡片头部管整条：整条恢复 / 整条删除。
 * - `member`：对话本身还活着，只是其中某几个工作区被单独归档（`folder.archivedMembers`）。
 *
 * 合并成一个 section 的旧版让人分不清自己看的是哪一类，而两类能做的操作根本不同。
 *
 * **两轴的工作区行都是可操作的实体**（各带归档时间 + 取消归档 + 永久删除），差别只在「取消归档」
 * 落到哪条轴上：member 轴就是把这条成员归档记录摘掉；folder 轴则意味着「整条已归档的对话里我只要
 * 这一个回来」，会连带解除整条归档并把其余工作区转为单独归档——所以那一支要先弹窗把代价讲清楚。
 */
type ArchiveAxis = 'folder' | 'member'

interface ArchivedFolderView {
  group: SidebarFolderGroup
  axis: ArchiveAxis
  members: ArchivedFolderMemberView[]
  /** 该对话现存工作区总数，用于说明单独恢复时其余成员转为归档的数量。 */
  totalMemberCount: number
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
  | { kind: 'workspace'; folder: ArchivedFolderView; member: ChatSessionListItem }
  | { kind: 'session'; member: ChatSessionListItem }

/** 只在「整条已归档、且还有别的工作区」时出现——它是唯一一次会改写整条对话归档态的成员操作。 */
interface PendingWorkspaceRestore {
  folder: ArchivedFolderView
  member: ChatSessionListItem
  remainingCount: number
}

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
    archivedRootSessions,
    deleteSession,
    deleteWorkspace,
    deletingSessionId,
    unarchiveSession,
    unarchiveWorkspace,
    unarchiveWorkspaceOnlyFromArchivedFolder,
  } = useChatSessionList()
  const [query, setQuery] = useState('')
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(() => new Set())
  const [pendingDelete, setPendingDelete] = useState<Nullable<PendingDelete>>(null)
  const [pendingRestore, setPendingRestore] = useState<Nullable<PendingWorkspaceRestore>>(null)

  const buildFolderView = useMemo(
    () =>
      (group: SidebarFolderGroup, axis: ArchiveAxis): ArchivedFolderView => {
        // folder 轴列全部成员（整条对话都归档了）；member 轴只列被单独归档的那几个。
        const allMembers = resolveAllMembers(group)
        const visibleMembers =
          axis === 'folder' ? allMembers : group.archivedMembers.map((e) => e.member)
        const memberArchivedAtById = new Map(
          group.archivedMembers.map((entry) => [entry.member.memberSessionId, entry.archivedAt])
        )
        const members = visibleMembers.map((member): ArchivedFolderMemberView => ({
          member,
          archivedAt:
            memberArchivedAtById.get(member.memberSessionId) ?? group.archivedAt ?? group.updatedAt,
        }))
        return {
          group,
          axis,
          members,
          totalMemberCount: allMembers.length,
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
      await unarchiveSession(folder.group.folderId)
    } catch (error) {
      showActionError(error, 'archive.restoreErrorTitle', 'archive.restoreErrorFallback')
    }
  }

  const restoreWorkspaceFromFolder = async (
    folder: ArchivedFolderView,
    member: ChatSessionListItem
  ): Promise<void> => {
    try {
      // folder 轴上这个成员没有自己的归档记录，能表达的只有「整条已归档的对话里我只要这一个回来」；
      // member 轴才是把成员归档记录单独摘掉。两条路径的语义差别在弹窗里已经跟用户讲过。
      if (folder.axis === 'folder') {
        await unarchiveWorkspaceOnlyFromArchivedFolder(member.memberSessionId)
      } else {
        await unarchiveWorkspace(member.memberSessionId)
      }
    } catch (error) {
      showActionError(error, 'archive.restoreErrorTitle', 'archive.restoreErrorFallback')
    }
  }

  /** folder 轴且还有别的工作区时先确认；其余情况（member 轴、独苗工作区）语义无歧义，直接执行。 */
  const requestRestoreWorkspace = (
    folder: ArchivedFolderView,
    member: ChatSessionListItem
  ): void => {
    const remainingCount = folder.totalMemberCount - 1
    if (folder.axis !== 'folder' || remainingCount <= 0) {
      void restoreWorkspaceFromFolder(folder, member)
      return
    }
    setPendingRestore({ folder, member, remainingCount })
  }

  const confirmRestoreWorkspace = async (): Promise<void> => {
    if (!pendingRestore) return
    const request = pendingRestore
    setPendingRestore(null)
    await restoreWorkspaceFromFolder(request.folder, request.member)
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
    return (
      <article key={folder.group.folderId} className={styles.folderDrawer} data-expanded={expanded}>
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
                  两条轴的工作区行都是可操作实体：单独取消归档 + 单独永久删除 + 各自的归档时间，
                  与文件夹行一致。folder 轴上「只恢复这一个」会改写整条对话的归档态，代价在
                  requestRestoreWorkspace 的确认弹窗里讲明白——旧版正是因为没这句提示才把它拿掉了。
                */}
                <div className={styles.workspacePreviewActions}>
                  <Button
                    variant="secondary"
                    size="sm"
                    className={styles.workspaceRestoreButton}
                    disabled={isPresent(deletingSessionId)}
                    onClick={() => requestRestoreWorkspace(folder, entry.member)}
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
                      setPendingDelete({ kind: 'workspace', folder, member: entry.member })
                    }
                  >
                    <TrashIcon size={15} />
                  </IconButton>
                </div>
                <time
                  className={styles.workspaceRowDate}
                  dateTime={new Date(entry.archivedAt).toISOString()}
                >
                  {formatArchivedAt(entry.archivedAt)}
                </time>
              </div>
            ))}
          </div>
        </div>
      </article>
    )
  }

  const matchedSessions = archivedRootSessions.filter(
    (session) =>
      !normalizedQuery || session.title.toLocaleLowerCase(locale).includes(normalizedQuery)
  )
  const hasArchives =
    !isEmpty(archivedFolders) || !isEmpty(archivedWorkspaces) || !isEmpty(archivedRootSessions)
  const hasMatches =
    !isEmpty(matchedFolders) || !isEmpty(matchedWorkspaces) || !isEmpty(matchedSessions)
  const hasQuery = !!query.trim()
  const pendingDeleteTitle = pendingDelete
    ? pendingDelete.kind === 'folder'
      ? pendingDelete.folder.title
      : pendingDelete.member.workspaceTitle
    : ''
  const pendingDeleteDescription =
    pendingDelete?.kind === 'workspace' || pendingDelete?.kind === 'session'
      ? t('archive.deleteWorkspaceDialogDescription')
      : t('archive.deleteDialogDescription')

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
            {!isEmpty(matchedSessions) && (
              <section className={styles.section}>
                <div className={styles.sectionHeader}>
                  <h2>{t('archive.sectionSessions')}</h2>
                </div>
                <div className={styles.sessionCard}>
                  {matchedSessions.map((session) => (
                    <article key={session.id} className={styles.workspacePreviewRow}>
                      <div className={styles.sessionMeta}>
                        <strong>{session.title || t('sidebar.newChat')}</strong>
                      </div>
                      <div className={styles.workspacePreviewActions}>
                        <Button
                          variant="secondary"
                          disabled={isPresent(deletingSessionId)}
                          onClick={() =>
                            void unarchiveWorkspace(session.id).catch((error) =>
                              showActionError(
                                error,
                                'archive.restoreErrorTitle',
                                'archive.restoreErrorFallback'
                              )
                            )
                          }
                        >
                          {t('archive.restore')}
                        </Button>
                        <IconButton
                          label={t('archive.deletePermanently')}
                          variant="destructiveGhost"
                          disabled={isPresent(deletingSessionId)}
                          onClick={() => setPendingDelete({ kind: 'session', member: session })}
                        >
                          <TrashIcon size={15} />
                        </IconButton>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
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
            <DialogDescription>{pendingDeleteDescription}</DialogDescription>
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

      <Dialog
        open={!!pendingRestore}
        onOpenChange={(open) => {
          if (!open) setPendingRestore(null)
        }}
      >
        <DialogContent className="velar-confirm-dialog">
          <DialogHeader>
            <DialogTitle>
              {t('archive.restoreWorkspaceDialogTitle', {
                title: pendingRestore?.member.workspaceTitle ?? '',
              })}
            </DialogTitle>
            <DialogDescription>
              {t('archive.restoreWorkspaceDialogDescription', {
                count: pendingRestore?.remainingCount ?? 0,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPendingRestore(null)}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" onClick={() => void confirmRestoreWorkspace()}>
              {t('archive.restoreWorkspaceConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  )
}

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
import type { WorkspaceSpaceKind } from '@velaros-ai/core/constants/workspaceSpaces'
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

type ArchiveSource = 'chat' | 'legacy-project'

interface ArchivedFolderView {
  group: SidebarFolderGroup
  source: ArchiveSource
  members: ArchivedFolderMemberView[]
  projectName: Nullable<string>
  title: string
  archivedAt: number
  fullyArchived: boolean
}

interface ArchivedFolderMemberView {
  member: ChatSessionListItem
  archivedAt: number
  independentlyArchived: boolean
}

type PendingDelete =
  | { kind: 'folder'; folder: ArchivedFolderView }
  | { kind: 'workspace'; member: ArchivedFolderMemberView }

function basename(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/\/$/, '')
  return normalized.split('/').at(-1) ?? normalized
}

function resolveSource(group: SidebarFolderGroup): ArchiveSource {
  return group.surfaceScope?.surface === 'workbench' ? 'legacy-project' : 'chat'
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
  const projectRoot =
    group.surfaceScope?.projectRoot ??
    members.find(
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

  const archivedFolders = useMemo<ArchivedFolderView[]>(
    () =>
      [...archivedFolderGroups, ...archivedWorkspaceGroups]
        .map((group): ArchivedFolderView => {
          const fullyArchived = isPresent(group.archivedAt)
          const individuallyArchivedById = new Map(
            group.archivedMembers.map((entry) => [entry.member.memberSessionId, entry] as const)
          )
          const visibleMembers = fullyArchived
            ? resolveAllMembers(group)
            : group.archivedMembers.map((entry) => entry.member)
          const members = visibleMembers.map((member): ArchivedFolderMemberView => {
            const independentlyArchived = individuallyArchivedById.get(member.memberSessionId)
            return {
              member,
              archivedAt: independentlyArchived?.archivedAt ?? group.archivedAt ?? group.updatedAt,
              independentlyArchived: !!independentlyArchived,
            }
          })
          const archivedAt = fullyArchived
            ? (group.archivedAt ?? group.updatedAt)
            : Math.max(...members.map((entry) => entry.archivedAt))
          return {
            group,
            source: resolveSource(group),
            members,
            projectName: resolveProjectName(group, visibleMembers),
            title: group.folderTitle.trim() || group.title.trim() || t('sidebar.newChat'),
            archivedAt,
            fullyArchived,
          }
        })
        .sort((left, right) => right.archivedAt - left.archivedAt),
    [archivedFolderGroups, archivedWorkspaceGroups, t]
  )

  const normalizedQuery = query.trim().toLocaleLowerCase(locale)
  const matchedFolders = useMemo(() => {
    if (!normalizedQuery) return archivedFolders
    return archivedFolders.filter((folder) =>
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
  }, [archivedFolders, locale, normalizedQuery])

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

  const sourceLabel = (source: ArchiveSource): string =>
    t(source === 'legacy-project' ? 'archive.sourceLegacyProject' : 'archive.sourceChat')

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

  const notifyLegacyProjectRestore = (
    source: ArchiveSource,
    projectName: Nullable<string>,
    fallbackTitle: string
  ): void => {
    if (source !== 'legacy-project') return
    messageLatest.current.open({
      title: tLatest.current('archive.restoredLegacyProjectTitle'),
      description: tLatest.current('archive.restoredLegacyProjectDescription', {
        name: projectName ?? fallbackTitle,
      }),
      tone: 'success',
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
      notifyLegacyProjectRestore(folder.source, folder.projectName, folder.title)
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
      notifyLegacyProjectRestore(folder.source, folder.projectName, member.workspaceTitle)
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
        await deleteWorkspace(pendingDelete.member.member.memberSessionId)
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
                <span className={styles.chip}>{sourceLabel(folder.source)}</span>
                {folder.projectName && (
                  <span className={styles.hostText}>{folder.projectName}</span>
                )}
                <span className={styles.hostText}>
                  {t('archive.workspaceCount', { count: folder.members.length })}
                </span>
              </span>
            </span>
          </button>
          {folder.fullyArchived && (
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
                  {entry.independentlyArchived && (
                    <IconButton
                      label={t('archive.deletePermanently')}
                      size="icon-sm"
                      variant="destructiveGhost"
                      className={styles.deleteButton}
                      disabled={isPresent(deletingSessionId)}
                      onClick={() => setPendingDelete({ kind: 'workspace', member: entry })}
                    >
                      <TrashIcon size={15} />
                    </IconButton>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </article>
    )
  }

  const hasArchives = !isEmpty(archivedFolders)
  const hasMatches = !isEmpty(matchedFolders)
  const hasQuery = !!query.trim()
  const pendingDeleteTitle = pendingDelete
    ? pendingDelete.kind === 'folder'
      ? pendingDelete.folder.title
      : pendingDelete.member.member.workspaceTitle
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

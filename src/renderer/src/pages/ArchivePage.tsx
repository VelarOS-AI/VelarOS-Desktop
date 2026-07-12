import { type ReactElement, useMemo, useState } from 'react'
import {
  ArchiveIcon,
  ChatCircleTextIcon,
  DatabaseIcon,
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
import { Select, type SelectOption } from '@velaros/ui/primitives/forms/Select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros/ui/primitives/overlays/Dialog'

import { useChatSessionList } from '@hooks/chat/runtime/hooks/useChat'
import type { SidebarFolderGroup } from '@hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

import styles from './ArchivePage.module.css'

type ArchiveKindFilter = 'all' | 'chat' | 'memory'

interface ArchivedFolderView {
  group: SidebarFolderGroup
  projectKey: string
  projectLabel: string
  title: string
}

interface ArchivedProjectSection {
  key: string
  label: string
  folders: ArchivedFolderView[]
}

function basename(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/\/$/, '')
  return normalized.split('/').at(-1) ?? normalized
}

function resolveArchivedProject(
  group: SidebarFolderGroup,
  labels: { browser: string; system: string; unknown: string }
): Pick<ArchivedFolderView, 'projectKey' | 'projectLabel'> {
  const projectRoot =
    group.surfaceScope?.projectRoot ??
    group.members.find(
      (member) => member.workspaceSpace === WorkspaceSpaceKind.Project && member.workspaceRoot
    )?.workspaceRoot
  if (projectRoot)
    return { projectKey: `project:${projectRoot}`, projectLabel: basename(projectRoot) }

  const browserMember = group.members.find(
    (member) => member.workspaceSpace === WorkspaceSpaceKind.Browser
  )
  if (browserMember) return { projectKey: 'browser', projectLabel: labels.browser }

  if (group.members.some((member) => member.workspaceSpace === WorkspaceSpaceKind.System))
    return { projectKey: 'system', projectLabel: labels.system }

  return { projectKey: 'unknown', projectLabel: labels.unknown }
}

export default function ArchivePage(): ReactElement {
  const { locale, t, tLatest, messageLatest } = useStableGlobalMessageTranslate()
  const { archivedFolderGroups, deleteSession, deletingSessionId, unarchiveSession } =
    useChatSessionList()
  const [query, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState<ArchiveKindFilter>('all')
  const [projectFilter, setProjectFilter] = useState('all')
  const [pendingDelete, setPendingDelete] = useState<Nullable<ArchivedFolderView>>(null)

  const archivedFolders = useMemo<ArchivedFolderView[]>(() => {
    const labels = {
      browser: t('archive.browserWorkspace'),
      system: t('archive.systemWorkspace'),
      unknown: t('archive.unknownProject'),
    }
    return archivedFolderGroups
      .map((group) => {
        const project = resolveArchivedProject(group, labels)
        return {
          group,
          ...project,
          title: group.title.trim() || group.folderTitle.trim() || t('sidebar.newChat'),
        }
      })
      .sort((left, right) => (right.group.archivedAt ?? 0) - (left.group.archivedAt ?? 0))
  }, [archivedFolderGroups, t])

  const projectOptions = useMemo<Array<SelectOption<string>>>(() => {
    const uniqueProjects = new Map<string, string>()
    for (const folder of archivedFolders) uniqueProjects.set(folder.projectKey, folder.projectLabel)
    return [
      { value: 'all', label: t('archive.allProjects'), icon: <FolderSimpleIcon size={16} /> },
      ...[...uniqueProjects].map(([value, label]) => ({
        value,
        label,
        icon: <FolderSimpleIcon size={16} />,
      })),
    ]
  }, [archivedFolders, t])
  const effectiveProjectFilter = projectOptions.some((option) => option.value === projectFilter)
    ? projectFilter
    : 'all'

  const kindOptions: Array<SelectOption<ArchiveKindFilter>> = [
    { value: 'all', label: t('archive.allSessions'), icon: <ArchiveIcon size={16} /> },
    { value: 'chat', label: t('archive.chatSessions'), icon: <ChatCircleTextIcon size={16} /> },
    { value: 'memory', label: t('archive.memorySessions'), icon: <DatabaseIcon size={16} /> },
  ]

  const sections = useMemo<ArchivedProjectSection[]>(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase(locale)
    const matched = archivedFolders.filter((folder) => {
      if (kindFilter !== 'all' && folder.group.kind !== kindFilter) return false
      if (effectiveProjectFilter !== 'all' && folder.projectKey !== effectiveProjectFilter)
        return false
      if (!normalizedQuery) return true
      const searchable = [
        folder.title,
        folder.projectLabel,
        folder.group.folderTitle,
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
    const byProject = new Map<string, ArchivedProjectSection>()
    for (const folder of matched) {
      const section = byProject.get(folder.projectKey) ?? {
        key: folder.projectKey,
        label: folder.projectLabel,
        folders: [],
      }
      section.folders.push(folder)
      byProject.set(folder.projectKey, section)
    }
    return [...byProject.values()]
  }, [archivedFolders, effectiveProjectFilter, kindFilter, locale, query])

  const formatArchivedAt = (value: Nullable<number>): string => {
    if (!isPresent(value)) return ''
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(value)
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

  const hasFilters = !!query.trim() || kindFilter !== 'all' || projectFilter !== 'all'

  return (
    <main className={styles.root}>
      <div className={styles.content}>
        <header className={styles.header}>
          <div>
            <h1>{t('archive.title')}</h1>
            <p>{t('archive.subtitle')}</p>
          </div>
        </header>

        <div className={styles.toolbar}>
          <label className={styles.searchField}>
            <MagnifyingGlassIcon size={19} aria-hidden="true" />
            <Input
              value={query}
              variant="ghost"
              placeholder={t('archive.searchPlaceholder')}
              aria-label={t('archive.searchPlaceholder')}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </label>
          <Select
            value={kindFilter}
            options={kindOptions}
            className={styles.filterSelect}
            onChange={setKindFilter}
          />
          <Select
            value={effectiveProjectFilter}
            options={projectOptions}
            className={styles.projectSelect}
            onChange={setProjectFilter}
          />
        </div>

        {sections.isEmpty ? (
          <section className={styles.emptyState}>
            <span className={styles.emptyIcon}>
              <ArchiveIcon size={26} />
            </span>
            <h2>{t(hasFilters ? 'archive.noResultsTitle' : 'archive.emptyTitle')}</h2>
            <p>{t(hasFilters ? 'archive.noResultsDescription' : 'archive.emptyDescription')}</p>
          </section>
        ) : (
          <div className={styles.sections}>
            {sections.map((section) => (
              <section key={section.key} className={styles.projectSection}>
                <div className={styles.projectHeader}>
                  <div className={styles.projectTitle}>
                    <FolderSimpleIcon size={21} />
                    <h2>{section.label}</h2>
                  </div>
                  <span>{t('archive.sessionCount', { count: section.folders.length })}</span>
                </div>
                <div className={styles.sessionCard}>
                  {section.folders.map((folder) => {
                    const pending = deletingSessionId === folder.group.folderId
                    return (
                      <article key={folder.group.folderId} className={styles.sessionRow}>
                        <div className={styles.sessionMeta}>
                          <h3>{folder.title}</h3>
                          <time dateTime={new Date(folder.group.archivedAt ?? 0).toISOString()}>
                            {formatArchivedAt(folder.group.archivedAt)}
                          </time>
                        </div>
                        <div className={styles.sessionActions}>
                          <IconButton
                            label={t('archive.deletePermanently')}
                            size="icon-sm"
                            variant="destructiveGhost"
                            className={styles.deleteButton}
                            disabled={isPresent(deletingSessionId)}
                            onClick={() => setPendingDelete(folder)}
                          >
                            <TrashIcon size={18} />
                          </IconButton>
                          <Button
                            variant="secondary"
                            size="sm"
                            className={styles.restoreButton}
                            disabled={isPresent(deletingSessionId)}
                            onClick={() => void restoreFolder(folder)}
                          >
                            {pending && <SpinnerGapIcon size={15} className={styles.spinIcon} />}
                            {t(pending ? 'archive.restoring' : 'archive.restore')}
                          </Button>
                        </div>
                      </article>
                    )
                  })}
                </div>
              </section>
            ))}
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

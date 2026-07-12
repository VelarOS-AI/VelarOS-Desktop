import { type ReactElement, useMemo, useState } from 'react'
import {
  ArchiveIcon,
  ChatCircleTextIcon,
  CodeIcon,
  DatabaseIcon,
  DesktopIcon,
  FolderSimpleIcon,
  GlobeIcon,
  MagnifyingGlassIcon,
  SpinnerGapIcon,
  TrashIcon,
} from '@phosphor-icons/react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { SegmentedControl } from '@velaros/ui/primitives/forms/SegmentedControl'
import { Select, type SelectOption } from '@velaros/ui/primitives/forms/Select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros/ui/primitives/overlays/Dialog'

import { WORKSPACE_SPACE_ORDER } from '@components/business/workspace/workspaceSpaceDescriptors'
import { useChatSessionList } from '@hooks/chat/runtime/hooks/useChat'
import type { SidebarFolderGroup } from '@hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

import styles from './ArchivePage.module.css'

/** 来源筛选：对话/工作台/记忆是「入口」维度，与下方按位置分组的维度正交。 */
type ArchiveSourceFilter = 'all' | 'chat' | 'workbench' | 'memory'
type ArchiveFolderSource = Exclude<ArchiveSourceFilter, 'all'>

type ArchiveSectionKind = 'project' | 'system' | 'browser' | 'unknown'

interface ArchivedFolderView {
  group: SidebarFolderGroup
  source: ArchiveFolderSource
  sectionKey: string
  sectionKind: ArchiveSectionKind
  sectionLabel: string
  memberSpaces: WorkspaceSpaceKind[]
  browserSiteHost: Nullable<string>
  title: string
}

interface ArchivedSection {
  key: string
  kind: ArchiveSectionKind
  label: string
  folders: ArchivedFolderView[]
}

function basename(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/\/$/, '')
  return normalized.split('/').at(-1) ?? normalized
}

function resolveFolderSource(group: SidebarFolderGroup): ArchiveFolderSource {
  if (group.kind === 'memory') return 'memory'
  if (group.surfaceScope?.surface === 'workbench') return 'workbench'
  return 'chat'
}

/** workbench 会话按 surfaceScope.projectRoot 并入对应项目分组，不单独立一类。 */
function resolveArchivedSection(
  group: SidebarFolderGroup,
  labels: { browser: string; project: (name: string) => string; system: string; unknown: string }
): Pick<ArchivedFolderView, 'sectionKey' | 'sectionKind' | 'sectionLabel'> {
  const projectRoot =
    group.surfaceScope?.projectRoot ??
    group.members.find(
      (member) => member.workspaceSpace === WorkspaceSpaceKind.Project && member.workspaceRoot
    )?.workspaceRoot
  if (projectRoot)
    return {
      sectionKey: `project:${projectRoot}`,
      sectionKind: 'project',
      sectionLabel: labels.project(basename(projectRoot)),
    }

  if (group.members.some((member) => member.workspaceSpace === WorkspaceSpaceKind.Browser))
    return { sectionKey: 'browser', sectionKind: 'browser', sectionLabel: labels.browser }

  if (group.members.some((member) => member.workspaceSpace === WorkspaceSpaceKind.System))
    return { sectionKey: 'system', sectionKind: 'system', sectionLabel: labels.system }

  return { sectionKey: 'unknown', sectionKind: 'unknown', sectionLabel: labels.unknown }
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

const SECTION_RANK: Record<ArchiveSectionKind, number> = {
  project: 0,
  system: 1,
  browser: 2,
  unknown: 3,
}

const SECTION_ICONS: Record<ArchiveSectionKind, ReactElement> = {
  project: <FolderSimpleIcon size={16} />,
  system: <DesktopIcon size={16} />,
  browser: <GlobeIcon size={16} />,
  unknown: <FolderSimpleIcon size={16} />,
}

export default function ArchivePage(): ReactElement {
  const { locale, t, tLatest, messageLatest } = useStableGlobalMessageTranslate()
  const { archivedFolderGroups, deleteSession, deletingSessionId, unarchiveSession } =
    useChatSessionList()
  const [query, setQuery] = useState('')
  const [sourceFilter, setSourceFilter] = useState<ArchiveSourceFilter>('all')
  const [locationFilter, setLocationFilter] = useState('all')
  const [pendingDelete, setPendingDelete] = useState<Nullable<ArchivedFolderView>>(null)

  const archivedFolders = useMemo<ArchivedFolderView[]>(() => {
    const labels = {
      browser: t('archive.browserWorkspace'),
      project: (name: string) => t('archive.projectSection', { name }),
      system: t('archive.systemWorkspace'),
      unknown: t('archive.unknownProject'),
    }
    return archivedFolderGroups
      .map((group) => ({
        group,
        ...resolveArchivedSection(group, labels),
        source: resolveFolderSource(group),
        memberSpaces: WORKSPACE_SPACE_ORDER.filter((space) =>
          group.members.some((member) => member.workspaceSpace === space)
        ),
        browserSiteHost: resolveBrowserSiteHost(group),
        title: group.title.trim() || group.folderTitle.trim() || t('sidebar.newChat'),
      }))
      .sort((left, right) => (right.group.archivedAt ?? 0) - (left.group.archivedAt ?? 0))
  }, [archivedFolderGroups, t])

  const locationOptions = useMemo<Array<SelectOption<string>>>(() => {
    const uniqueLocations = new Map<string, string>()
    for (const folder of archivedFolders)
      uniqueLocations.set(folder.sectionKey, folder.sectionLabel)
    return [
      { value: 'all', label: t('archive.allLocations'), icon: <FolderSimpleIcon size={16} /> },
      ...[...uniqueLocations].map(([value, label]) => ({
        value,
        label,
        icon: <FolderSimpleIcon size={16} />,
      })),
    ]
  }, [archivedFolders, t])
  const effectiveLocationFilter = locationOptions.some((option) => option.value === locationFilter)
    ? locationFilter
    : 'all'

  const sourceOptions: Array<{ value: ArchiveSourceFilter; label: string }> = [
    { value: 'all', label: t('archive.filterAll') },
    { value: 'chat', label: t('archive.filterChat') },
    { value: 'workbench', label: t('archive.filterWorkbench') },
    { value: 'memory', label: t('archive.filterMemory') },
  ]

  const sections = useMemo<ArchivedSection[]>(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase(locale)
    const matched = archivedFolders.filter((folder) => {
      if (sourceFilter !== 'all' && folder.source !== sourceFilter) return false
      if (effectiveLocationFilter !== 'all' && folder.sectionKey !== effectiveLocationFilter)
        return false
      if (!normalizedQuery) return true
      const searchable = [
        folder.title,
        folder.sectionLabel,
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
    const bySection = new Map<string, ArchivedSection>()
    for (const folder of matched) {
      const section = bySection.get(folder.sectionKey) ?? {
        key: folder.sectionKey,
        kind: folder.sectionKind,
        label: folder.sectionLabel,
        folders: [],
      }
      section.folders.push(folder)
      bySection.set(folder.sectionKey, section)
    }
    return [...bySection.values()].sort((left, right) => {
      if (SECTION_RANK[left.kind] !== SECTION_RANK[right.kind])
        return SECTION_RANK[left.kind] - SECTION_RANK[right.kind]
      const leftLatest = left.folders[0]?.group.archivedAt ?? 0
      const rightLatest = right.folders[0]?.group.archivedAt ?? 0
      return rightLatest - leftLatest
    })
  }, [archivedFolders, effectiveLocationFilter, locale, query, sourceFilter])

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

  /** 与所在分组同义的单一空间徽章不重复展示（如系统分组里的纯系统会话）。 */
  const resolveChipSpaces = (folder: ArchivedFolderView): WorkspaceSpaceKind[] => {
    if (folder.memberSpaces.length > 1) return folder.memberSpaces
    const impliedSpace: Partial<Record<ArchiveSectionKind, WorkspaceSpaceKind>> = {
      project: WorkspaceSpaceKind.Project,
      system: WorkspaceSpaceKind.System,
      browser: WorkspaceSpaceKind.Browser,
    }
    return folder.memberSpaces.filter((space) => space !== impliedSpace[folder.sectionKind])
  }

  const resolveRowIcon = (folder: ArchivedFolderView): ReactElement => {
    if (folder.source === 'workbench') return <CodeIcon size={17} />
    if (folder.source === 'memory') return <DatabaseIcon size={17} />
    if (folder.sectionKind === 'browser') return <GlobeIcon size={17} />
    return <ChatCircleTextIcon size={17} />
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

  const hasFilters = !!query.trim() || sourceFilter !== 'all' || locationFilter !== 'all'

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
            <SegmentedControl
              value={sourceFilter}
              options={sourceOptions}
              className={styles.sourceFilter}
              onChange={setSourceFilter}
            />
            {locationOptions.length > 2 && (
              <Select
                value={effectiveLocationFilter}
                options={locationOptions}
                className={styles.locationSelect}
                onChange={setLocationFilter}
              />
            )}
          </div>
        )}

        {sections.isEmpty ? (
          <section className={styles.emptyState}>
            <span className={styles.emptyIcon}>
              <ArchiveIcon size={22} />
            </span>
            <h2>{t(hasFilters ? 'archive.noResultsTitle' : 'archive.emptyTitle')}</h2>
            <p>{t(hasFilters ? 'archive.noResultsDescription' : 'archive.emptyDescription')}</p>
          </section>
        ) : (
          <div className={styles.sections}>
            {sections.map((section) => (
              <section key={section.key} className={styles.section}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionTitle}>
                    {SECTION_ICONS[section.kind]}
                    <h2>{section.label}</h2>
                  </div>
                  <span>{t('archive.sessionCount', { count: section.folders.length })}</span>
                </div>
                <div className={styles.sessionCard}>
                  {section.folders.map((folder) => {
                    const pending = deletingSessionId === folder.group.folderId
                    const chipSpaces = resolveChipSpaces(folder)
                    const hasMetaLine =
                      folder.source !== 'chat' || !chipSpaces.isEmpty || !!folder.browserSiteHost
                    return (
                      <article key={folder.group.folderId} className={styles.sessionRow}>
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
                              {folder.source === 'workbench' && (
                                <span className={styles.chipAccent}>
                                  {t('archive.workbenchBadge')}
                                </span>
                              )}
                              {folder.source === 'memory' && (
                                <span className={styles.chip}>{t('archive.memoryBadge')}</span>
                              )}
                              {chipSpaces.map((space) => (
                                <span key={space} className={styles.chip}>
                                  {spaceChipLabel(space)}
                                </span>
                              ))}
                              {folder.browserSiteHost && (
                                <span className={styles.hostText}>{folder.browserSiteHost}</span>
                              )}
                            </div>
                          )}
                        </div>
                        <time
                          className={styles.rowDate}
                          dateTime={new Date(folder.group.archivedAt ?? 0).toISOString()}
                        >
                          {formatArchivedAt(folder.group.archivedAt)}
                        </time>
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
                            onClick={() => setPendingDelete(folder)}
                          >
                            <TrashIcon size={16} />
                          </IconButton>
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

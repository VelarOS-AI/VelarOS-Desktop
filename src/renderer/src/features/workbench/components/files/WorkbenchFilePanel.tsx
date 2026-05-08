import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
} from 'react'
import {
  ArrowClockwiseIcon,
  CaretDownIcon,
  DotsThreeIcon,
  FilePlusIcon,
  FolderPlusIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  TrashIcon,
  XIcon,
} from '@phosphor-icons/react'
import type { WorkbenchDirectoryEntry, WorkbenchSearchEntriesResult } from '@shared/types'
import { Button, Input, ScrollArea } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import { WorkbenchFileSearchResults } from '@/features/workbench/components/files/WorkbenchFileSearchResults'
import {
  WorkbenchFileTree,
  createWorkbenchTreeEntry,
  type WorkbenchFileTreeApi,
} from '@/features/workbench/components/files/WorkbenchFileTree'
import type { WorkbenchContentSearchMatch } from '@/features/workbench/models/files/workbenchContentSearchModel'
import {
  buildWorkbenchFileSearchNavigationItems,
  getWorkbenchFileSearchKeyboardAction,
  type WorkbenchFileSearchNavigationItem,
} from '@/features/workbench/models/files/workbenchFileSearchNavigationModel'
import type { WorkbenchGitDecorationMap } from '@/features/workbench/models/git/workbenchGitModel'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import { ROOT_PATH } from '@/features/workbench/models/shared/workbenchUtils'

interface WorkbenchFilePanelProps {
  project: WorkbenchProject
  rootEntries: WorkbenchDirectoryEntry[]
  selectedEntryPath: string | null
  expandedPaths: Set<string>
  childrenByPath: Map<string, WorkbenchDirectoryEntry[]>
  searchQuery: string
  normalizedSearchQuery: string
  searchResult: WorkbenchSearchEntriesResult | null
  contentSearchMatches: WorkbenchContentSearchMatch[]
  searchActive: boolean
  isLoadingTree: boolean
  isMutatingTree: boolean
  isSearchingEntries: boolean
  isIndexingProject: boolean
  gitDecorations: WorkbenchGitDecorationMap
  onSelectEntryPath: (path: string | null) => void
  onCreateEntry: (
    type: WorkbenchDirectoryEntry['type'],
    parentEntry: WorkbenchDirectoryEntry | null,
    name: string
  ) => Promise<WorkbenchDirectoryEntry | null>
  onRenameEntry: (
    entry: WorkbenchDirectoryEntry,
    name: string
  ) => Promise<WorkbenchDirectoryEntry | null>
  onDeleteEntries: (entries: WorkbenchDirectoryEntry[]) => Promise<void>
  onMoveEntries: (
    entries: WorkbenchDirectoryEntry[],
    parentEntry: WorkbenchDirectoryEntry | null,
    index: number
  ) => Promise<void>
  onSearchQueryChange: (query: string) => void
  onResetSearch: () => void
  onRefreshProject: () => void
  onCloseProject?: () => void
  onOpenSearchEntry: (entry: WorkbenchDirectoryEntry) => void
  onOpenContentSearchMatch: (match: WorkbenchContentSearchMatch) => void
  onSetDirectoryOpen: (path: string, open: boolean) => void
  onSelectFile: (path: string) => void
}

export function WorkbenchFilePanel({
  project,
  rootEntries,
  selectedEntryPath,
  expandedPaths,
  childrenByPath,
  searchQuery,
  normalizedSearchQuery,
  searchResult,
  contentSearchMatches,
  searchActive,
  isLoadingTree,
  isMutatingTree,
  isSearchingEntries,
  isIndexingProject,
  gitDecorations,
  onSelectEntryPath,
  onCreateEntry,
  onRenameEntry,
  onDeleteEntries,
  onMoveEntries,
  onSearchQueryChange,
  onResetSearch,
  onRefreshProject,
  onCloseProject,
  onOpenSearchEntry,
  onOpenContentSearchMatch,
  onSetDirectoryOpen,
  onSelectFile,
}: WorkbenchFilePanelProps): ReactElement {
  const { t } = useI18n()
  const treeScrollRef = useRef<HTMLDivElement>(null)
  const [treeApi, setTreeApi] = useState<WorkbenchFileTreeApi | null>(null)
  const [isSearchVisible, setIsSearchVisible] = useState(false)
  const [isTreeOptionsOpen, setIsTreeOptionsOpen] = useState(false)
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    entry: WorkbenchDirectoryEntry
  } | null>(null)
  const [activeSearchResultIndex, setActiveSearchResultIndex] = useState(0)
  const searchEntries = searchResult?.entries ?? []
  const rootTreeEntry = useMemo(
    () =>
      ({
        name: project.name,
        path: ROOT_PATH,
        type: 'directory',
        size: null,
        modifiedAt: null,
        hasChildren: true,
      }) satisfies WorkbenchDirectoryEntry,
    [project.name]
  )
  const treeRootEntries = useMemo(() => [rootTreeEntry], [rootTreeEntry])
  const treeChildrenByPath = useMemo(() => {
    const next = new Map(childrenByPath)
    next.set(ROOT_PATH, rootEntries)
    return next
  }, [childrenByPath, rootEntries])
  const searchNavigationItems = useMemo(
    () => buildWorkbenchFileSearchNavigationItems(searchEntries, contentSearchMatches),
    [contentSearchMatches, searchEntries]
  )
  const activeSearchResultId = searchNavigationItems[activeSearchResultIndex]?.id ?? null

  useEffect(() => {
    if (!contextMenu && !isTreeOptionsOpen) {
      return
    }

    const close = (): void => {
      setContextMenu(null)
      setIsTreeOptionsOpen(false)
    }
    const handleKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        close()
      }
    }

    window.addEventListener('mousedown', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [contextMenu, isTreeOptionsOpen])

  useEffect(() => {
    if (activeSearchResultIndex >= searchNavigationItems.length) {
      setActiveSearchResultIndex(Math.max(0, searchNavigationItems.length - 1))
    }
  }, [activeSearchResultIndex, searchNavigationItems.length])

  function openContextMenu(entry: WorkbenchDirectoryEntry, event: MouseEvent): void {
    event.preventDefault()
    event.stopPropagation()
    onSelectEntryPath(entry.path)
    setContextMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 212)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 176)),
      entry,
    })
  }

  function openRootContextMenu(event: MouseEvent): void {
    if (event.target instanceof HTMLElement && event.target.closest('button, [data-tree-path]')) {
      return
    }

    event.preventDefault()
    setContextMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 212)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 176)),
      entry: rootTreeEntry,
    })
  }

  function runContextAction(action: () => void): void {
    setContextMenu(null)
    action()
  }

  function runTreeOptionAction(action: () => void): void {
    setIsTreeOptionsOpen(false)
    action()
  }

  function toggleSearch(): void {
    setIsSearchVisible((visible) => {
      if (visible) {
        onResetSearch()
      }
      setActiveSearchResultIndex(0)
      return !visible
    })
  }

  function scrollSearchResultIntoView(id: string): void {
    window.requestAnimationFrame(() => {
      const row = treeScrollRef.current?.querySelector<HTMLButtonElement>(
        `[data-search-result-id="${CSS.escape(id)}"]`
      )
      row?.scrollIntoView({ block: 'nearest' })
    })
  }

  function setActiveSearchResult(index: number): void {
    setActiveSearchResultIndex(index)
    const nextId = searchNavigationItems[index]?.id
    if (nextId) {
      scrollSearchResultIntoView(nextId)
    }
  }

  function openSearchNavigationItem(item: WorkbenchFileSearchNavigationItem): void {
    if (item.kind === 'entry') {
      onOpenSearchEntry(item.entry)
      return
    }

    onOpenContentSearchMatch(item.match)
  }

  function handleSearchInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      toggleSearch()
      return
    }

    const action = getWorkbenchFileSearchKeyboardAction(
      event.key,
      activeSearchResultIndex,
      searchNavigationItems.length
    )
    if (!action) {
      return
    }

    event.preventDefault()
    if (action.kind === 'set-active') {
      setActiveSearchResult(action.index)
      return
    }

    const item = searchNavigationItems[activeSearchResultIndex]
    if (item) {
      openSearchNavigationItem(item)
    }
  }

  return (
    <aside className={styles.filePanel}>
      <div className={styles.panelHeader}>
        <div className={styles.panelTitleGroup}>
          <button
            type="button"
            className={styles.panelTitleButton}
            title={t('workbench.projectViewOptions')}
            aria-label={t('workbench.projectViewOptions')}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              setIsTreeOptionsOpen((isOpen) => !isOpen)
            }}
          >
            <span>{t('workbench.projectView')}</span>
            <CaretDownIcon size={12} />
          </button>
        </div>
        <div className={styles.panelActions}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title={t('workbench.searchFiles')}
            aria-label={t('workbench.searchFiles')}
            data-active={isSearchVisible ? 'true' : 'false'}
            onClick={toggleSearch}
          >
            <MagnifyingGlassIcon size={15} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title={t('workbench.projectViewOptions')}
            aria-label={t('workbench.projectViewOptions')}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              setIsTreeOptionsOpen((isOpen) => !isOpen)
            }}
          >
            <DotsThreeIcon size={15} weight="bold" />
          </Button>
        </div>
        {onCloseProject ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title={t('workbench.closeProject')}
            aria-label={t('workbench.closeProject')}
            onClick={onCloseProject}
          >
            <XIcon size={15} />
          </Button>
        ) : null}
        {isTreeOptionsOpen ? (
          <div className={styles.treeOptionsMenu} onMouseDown={(event) => event.stopPropagation()}>
            <button
              type="button"
              disabled={isMutatingTree || !treeApi}
              onClick={() => runTreeOptionAction(() => createWorkbenchTreeEntry(treeApi, 'file'))}
            >
              <FilePlusIcon size={14} />
              <span>{t('workbench.createFile')}</span>
            </button>
            <button
              type="button"
              disabled={isMutatingTree || !treeApi}
              onClick={() =>
                runTreeOptionAction(() => createWorkbenchTreeEntry(treeApi, 'directory'))
              }
            >
              <FolderPlusIcon size={14} />
              <span>{t('workbench.createDirectory')}</span>
            </button>
            <button
              type="button"
              disabled={isLoadingTree}
              onClick={() => runTreeOptionAction(onRefreshProject)}
            >
              <ArrowClockwiseIcon size={14} />
              <span>{t('common.refresh')}</span>
            </button>
          </div>
        ) : null}
      </div>
      {isSearchVisible ? (
        <div className={styles.searchBar}>
          <div className={styles.searchInputShell}>
            <MagnifyingGlassIcon size={13} />
            <Input
              size="sm"
              variant="ghost"
              value={searchQuery}
              autoFocus
              placeholder={t('workbench.quickOpenPlaceholder')}
              onChange={(event) => {
                setActiveSearchResultIndex(0)
                onSearchQueryChange(event.target.value)
              }}
              onKeyDown={handleSearchInputKeyDown}
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title={t('common.cancel')}
            aria-label={t('common.cancel')}
            onClick={toggleSearch}
          >
            <XIcon size={14} />
          </Button>
        </div>
      ) : null}
      <ScrollArea
        ref={treeScrollRef}
        className={styles.treeScroll}
        aria-label={t('workbench.files')}
        onContextMenu={openRootContextMenu}
      >
        {searchActive ? (
          <WorkbenchFileSearchResults
            activeSearchResultId={activeSearchResultId}
            contentSearchMatches={contentSearchMatches}
            gitDecorations={gitDecorations}
            isIndexingProject={isIndexingProject}
            isSearchingEntries={isSearchingEntries}
            searchEntries={searchEntries}
            searchResult={searchResult}
            selectedEntryPath={selectedEntryPath}
            onActivateSearchResult={setActiveSearchResultIndex}
            onContextMenuEntry={openContextMenu}
            onOpenContentSearchMatch={onOpenContentSearchMatch}
            onOpenSearchEntry={onOpenSearchEntry}
          />
        ) : (
          <>
            <WorkbenchFileTree
              entries={treeRootEntries}
              selectedPath={selectedEntryPath}
              expandedPaths={expandedPaths}
              childrenByPath={treeChildrenByPath}
              gitDecorations={gitDecorations}
              searchTerm={!searchActive && isSearchVisible ? normalizedSearchQuery : ''}
              isMutatingTree={isMutatingTree}
              onTreeApiChange={setTreeApi}
              onSetDirectoryOpen={onSetDirectoryOpen}
              onSelectEntryPath={onSelectEntryPath}
              onSelectFile={onSelectFile}
              onContextMenuEntry={openContextMenu}
              onCreateEntry={onCreateEntry}
              onRenameEntry={onRenameEntry}
              onDeleteEntries={onDeleteEntries}
              onMoveEntries={onMoveEntries}
            />
            {!rootEntries.length ? (
              <p className={styles.panelEmpty}>
                {isLoadingTree ? t('workbench.loadingFiles') : t('workbench.noFiles')}
              </p>
            ) : null}
          </>
        )}
        {isSearchVisible && !searchActive && normalizedSearchQuery.length === 1 ? (
          <p className={styles.panelEmpty}>{t('workbench.searchNeedsMoreInput')}</p>
        ) : null}
      </ScrollArea>
      {contextMenu ? (
        <div
          className={styles.treeContextMenu}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            disabled={isMutatingTree}
            onClick={() =>
              runContextAction(
                () =>
                  void treeApi?.create({
                    type: 'leaf',
                    parentId:
                      contextMenu.entry.type === 'directory'
                        ? contextMenu.entry.path
                        : (treeApi.get(contextMenu.entry.path)?.parent?.id ?? ROOT_PATH),
                  })
              )
            }
          >
            <FilePlusIcon size={14} />
            <span>{t('workbench.createFile')}</span>
          </button>
          <button
            type="button"
            disabled={isMutatingTree}
            onClick={() =>
              runContextAction(
                () =>
                  void treeApi?.create({
                    type: 'internal',
                    parentId:
                      contextMenu.entry.type === 'directory'
                        ? contextMenu.entry.path
                        : (treeApi.get(contextMenu.entry.path)?.parent?.id ?? ROOT_PATH),
                  })
              )
            }
          >
            <FolderPlusIcon size={14} />
            <span>{t('workbench.createDirectory')}</span>
          </button>
          <button
            type="button"
            disabled={isMutatingTree || contextMenu.entry.path === ROOT_PATH}
            onClick={() =>
              runContextAction(() => {
                void treeApi?.edit(contextMenu.entry.path)
              })
            }
          >
            <PencilSimpleIcon size={14} />
            <span>{t('workbench.renameEntry')}</span>
          </button>
          <button
            type="button"
            className={styles.treeContextMenuDanger}
            disabled={isMutatingTree || contextMenu.entry.path === ROOT_PATH}
            onClick={() =>
              runContextAction(() => {
                void treeApi?.delete([contextMenu.entry.path])
              })
            }
          >
            <TrashIcon size={14} />
            <span>{t('workbench.deleteEntry')}</span>
          </button>
        </div>
      ) : null}
    </aside>
  )
}

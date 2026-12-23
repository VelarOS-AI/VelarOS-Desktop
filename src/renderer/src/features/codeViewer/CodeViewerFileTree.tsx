import {
  type CSSProperties,
  Fragment,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { FolderIcon } from '@phosphor-icons/react/dist/csr/Folder'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { PlayCircleIcon } from '@phosphor-icons/react/dist/csr/PlayCircle'
import type {
  WorkspaceProjectContentSearchMatch,
  WorkspaceProjectDirectoryEntry,
} from '@velaros/ipc'
import { useMemoizedFn } from 'ahooks'

import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { isEmpty, toOptional } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { CodeViewerFileIcon } from './CodeViewerFileIcon'
import type { CodeViewerGitDecorations } from './codeViewerTypes'

import styles from '@/styles/features/CodeViewer.module.css'

const DirectoryListLimit = 600
const SearchDebounceMs = 250
const SearchEntriesLimit = 30
const SearchContentLimit = 40

function TreeEntryIcon({
  entry,
  expanded = false,
}: {
  entry: WorkspaceProjectDirectoryEntry
  expanded?: boolean
}): ReactElement {
  const Folder = expanded ? FolderOpenIcon : FolderIcon
  return (
    <span className={styles.treeFileIcon} aria-hidden="true">
      {entry.type === 'directory' ? (
        <Folder size={15} weight="fill" />
      ) : (
        <>
          <CodeViewerFileIcon fileName={entry.name} />
          {/\.(?:spec|test)\.[^.]+$/iu.test(entry.name) && (
            <PlayCircleIcon className={styles.treeTestBadge} weight="fill" size={8} />
          )}
        </>
      )}
    </span>
  )
}

interface CodeViewerFileTreeProps {
  sessionId: string
  workspaceRootPath: string
  selectedPath: Nullable<string>
  gitDecorations: CodeViewerGitDecorations
  /** 变更信号（工作区文件变化事件计数）;变化时重载已加载目录。 */
  refreshKey: number
  onOpenFile: (path: string, options?: { focusLine?: number }) => void
}

interface FileTreeSearchResults {
  entries: WorkspaceProjectDirectoryEntry[]
  matches: WorkspaceProjectContentSearchMatch[]
}

type DirectoryOutcome =
  | { status: 'ready'; entries: WorkspaceProjectDirectoryEntry[] }
  | { status: 'error'; error: AppError }

interface RootDirectoryState {
  sessionId: string
  projectRoot: string
  outcome: Nullable<DirectoryOutcome>
}

interface ChildDirectoryRead {
  request: symbol
  outcome: Nullable<DirectoryOutcome>
}

interface FileTreeSearchRequest {
  sessionId: string
  projectRoot: string
  query: string
}

interface FileTreeSearchState {
  request: FileTreeSearchRequest
  outcome:
    | { status: 'idle' | 'loading' }
    | { status: 'ready'; results: FileTreeSearchResults }
    | { status: 'error'; error: AppError }
}

function sortDirectoryEntries(
  entries: WorkspaceProjectDirectoryEntry[]
): WorkspaceProjectDirectoryEntry[] {
  return [...entries].sort((left, right) => {
    if (left.type !== right.type) return left.type === 'directory' ? -1 : 1
    return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' })
  })
}

function hasChangedDescendant(
  directoryPath: string,
  gitDecorations: CodeViewerGitDecorations
): boolean {
  const prefix = `${directoryPath}/`
  for (const path of gitDecorations.keys()) {
    if (path.startsWith(prefix)) return true
  }
  return false
}

async function searchProjectFiles(request: FileTreeSearchRequest): Promise<FileTreeSearchResults> {
  const query = request.query.trim()
  const [entries, content] = await Promise.all([
    rendererIpc.project
      .searchProjectEntries({
        sessionId: request.sessionId,
        projectRoot: request.projectRoot,
        query,
        limit: SearchEntriesLimit,
      })
      .then((result) => Result.unwrap(result)),
    rendererIpc.project
      .searchProjectContent({
        sessionId: request.sessionId,
        projectRoot: request.projectRoot,
        query,
        limit: SearchContentLimit,
        maxResultsPerFile: 3,
      })
      .then((result) => Result.unwrap(result)),
  ])
  return { entries: entries.entries, matches: content.matches }
}

/** 纯读文件树：项目目录惰性展开 + 文件名/内容双通道搜索。 */
export function CodeViewerFileTree({
  sessionId,
  workspaceRootPath,
  selectedPath,
  gitDecorations,
  refreshKey,
  onOpenFile,
}: CodeViewerFileTreeProps): ReactElement {
  const { locale, t } = useI18n()
  const timers = useTimerScope('CodeViewerFileTree')
  const [rootDirectory, setRootDirectory] = useState<RootDirectoryState>(() => ({
    sessionId,
    projectRoot: workspaceRootPath,
    outcome: null,
  }))
  const [childrenByPath, setChildrenByPath] = useState<ReadonlyMap<string, ChildDirectoryRead>>(
    () => new Map()
  )
  const [expandedPaths, setExpandedPaths] = useState<ReadonlySet<string>>(() => new Set())
  const [search, setSearch] = useState<FileTreeSearchState>(() => ({
    request: { sessionId, projectRoot: workspaceRootPath, query: '' },
    outcome: { status: 'idle' },
  }))
  const expandedPathsRef = useRef(expandedPaths)
  expandedPathsRef.current = expandedPaths
  const loadGeneration = useRef(0)
  const searchIsCurrent =
    search.request.sessionId === sessionId && search.request.projectRoot === workspaceRootPath
  const searchQuery = searchIsCurrent ? search.request.query : ''
  const rootOutcome =
    rootDirectory.sessionId === sessionId && rootDirectory.projectRoot === workspaceRootPath
      ? rootDirectory.outcome
      : null

  const loadDirectory = useMemoizedFn(
    async (path: Nullable<string>): Promise<WorkspaceProjectDirectoryEntry[]> => {
      const result = Result.unwrap(
        await rendererIpc.project.listProjectDirectory({
          sessionId,
          projectRoot: workspaceRootPath,
          path: toOptional(path),
          limit: DirectoryListLimit,
        })
      )
      return sortDirectoryEntries(result.entries)
    }
  )

  const loadChildDirectory = useMemoizedFn((path: string, generation: number): void => {
    const request = Symbol(path)
    setChildrenByPath((current) => {
      const previous = current.get(path)?.outcome
      const next = new Map(current)
      next.set(path, { request, outcome: previous?.status === 'ready' ? previous : null })
      return next
    })

    const publish = (outcome: DirectoryOutcome): void => {
      if (generation !== loadGeneration.current) return
      setChildrenByPath((current) => {
        if (current.get(path)?.request !== request) return current
        const next = new Map(current)
        next.set(path, { request, outcome })
        return next
      })
    }
    void loadDirectory(path).then(
      (entries) => publish({ status: 'ready', entries }),
      (error: unknown) => publish({ status: 'error', error: AppError.from(error) })
    )
  })

  useEffect(() => {
    const expanded = new Set<string>()
    setChildrenByPath(new Map())
    setExpandedPaths(expanded)
    expandedPathsRef.current = expanded
    setSearch({
      request: { sessionId, projectRoot: workspaceRootPath, query: '' },
      outcome: { status: 'idle' },
    })
  }, [sessionId, workspaceRootPath])

  useEffect(() => {
    const generation = ++loadGeneration.current
    const scope = { sessionId, projectRoot: workspaceRootPath }
    setRootDirectory((current) =>
      current.sessionId === sessionId &&
      current.projectRoot === workspaceRootPath &&
      current.outcome?.status === 'ready'
        ? current
        : { ...scope, outcome: null }
    )
    const publish = (outcome: DirectoryOutcome): void => {
      if (generation === loadGeneration.current) setRootDirectory({ ...scope, outcome })
    }
    void loadDirectory(null).then(
      (entries) => publish({ status: 'ready', entries }),
      (error: unknown) => publish({ status: 'error', error: AppError.from(error) })
    )
    const expanded = expandedPathsRef.current
    // 折叠目录的缓存失效；新展开的读取由自己的记录发布，不被整表回执覆盖。
    setChildrenByPath((current) => new Map([...current].filter(([path]) => expanded.has(path))))
    for (const path of expanded) loadChildDirectory(path, generation)
    return () => {
      loadGeneration.current++
    }
  }, [loadChildDirectory, loadDirectory, refreshKey, sessionId, workspaceRootPath])

  useEffect(() => {
    const request = search.request
    const query = request.query.trim()
    if (request.sessionId !== sessionId || request.projectRoot !== workspaceRootPath || !query)
      return

    let cancelled = false
    const publish = (outcome: FileTreeSearchState['outcome']): void => {
      if (cancelled) return
      setSearch((current) => (current.request === request ? { request, outcome } : current))
    }
    const timer = timers.after(SearchDebounceMs, () => {
      void searchProjectFiles(request).then(
        (results) => publish({ status: 'ready', results }),
        (error: unknown) => publish({ status: 'error', error: AppError.from(error) })
      )
    })

    return () => {
      cancelled = true
      timer.cancel()
    }
  }, [search.request, sessionId, timers, workspaceRootPath])

  const toggleDirectory = useMemoizedFn((entry: WorkspaceProjectDirectoryEntry): void => {
    const isExpanded = expandedPathsRef.current.has(entry.path)
    const next = new Set(expandedPathsRef.current)
    if (isExpanded) next.delete(entry.path)
    else next.add(entry.path)
    expandedPathsRef.current = next
    setExpandedPaths(next)

    if (isExpanded) return
    loadChildDirectory(entry.path, loadGeneration.current)
  })

  const renderEntryRows = (entries: WorkspaceProjectDirectoryEntry[], depth: number): ReactNode =>
    entries.map((entry) => {
      const isDirectory = entry.type === 'directory'
      const isExpanded = isDirectory && expandedPaths.has(entry.path)
      const children = isExpanded ? childrenByPath.get(entry.path)?.outcome : null
      const gitStatus = gitDecorations.get(entry.path)

      return (
        <Fragment key={entry.path}>
          <button
            type="button"
            className={styles.treeRow}
            data-selected={!isDirectory && selectedPath === entry.path}
            data-git={gitStatus}
            data-ignored={!!entry.gitIgnored}
            data-test-directory={isDirectory && /^(?:__tests__|tests?)$/iu.test(entry.name)}
            aria-expanded={isDirectory ? isExpanded : undefined}
            style={{ '--code-viewer-tree-depth': depth } as CSSProperties}
            title={entry.path}
            onClick={() => {
              if (isDirectory) toggleDirectory(entry)
              else onOpenFile(entry.path)
            }}
          >
            <span className={styles.treeCaret} aria-hidden="true">
              {isDirectory &&
                (isExpanded ? <CaretDownIcon size={13} /> : <CaretRightIcon size={13} />)}
            </span>
            <TreeEntryIcon entry={entry} expanded={isExpanded} />
            <span className={styles.treeName}>{entry.name}</span>
            {isDirectory && hasChangedDescendant(entry.path, gitDecorations) && (
              <span className={styles.treeDirtyDot} aria-hidden="true" />
            )}
          </button>
          {isExpanded &&
            (children?.status === 'ready' ? (
              renderEntryRows(children.entries, depth + 1)
            ) : children?.status === 'error' ? (
              <div
                className={styles.treeLoading}
                style={{ '--code-viewer-tree-depth': depth + 1 } as CSSProperties}
                role="alert"
              >
                {translateAppErrorMessage(locale, children.error)}
              </div>
            ) : (
              <div
                className={styles.treeLoading}
                style={{ '--code-viewer-tree-depth': depth + 1 } as CSSProperties}
                aria-busy="true"
              >
                {t('codeViewer.treeLoading')}
              </div>
            ))}
        </Fragment>
      )
    })

  const renderSearchResults = (results: FileTreeSearchResults): ReactNode => {
    if (isEmpty(results.entries) && isEmpty(results.matches))
      return <div className={styles.treeEmpty}>{t('codeViewer.searchNoResults')}</div>

    return (
      <>
        {results.entries.map((entry) => (
          <button
            key={`entry:${entry.path}`}
            type="button"
            className={`${styles.searchResultRow} ${styles.searchResultFileRow}`}
            title={entry.path}
            onClick={() => {
              if (entry.type !== 'directory') onOpenFile(entry.path)
            }}
          >
            <TreeEntryIcon entry={entry} />
            <span className={styles.searchResultPath}>{entry.path}</span>
          </button>
        ))}
        {results.matches.map((match, index) => (
          <button
            key={`match:${match.path}:${match.line}:${index}`}
            type="button"
            className={styles.searchResultRow}
            title={`${match.path}:${match.line}`}
            onClick={() => onOpenFile(match.path, { focusLine: match.line })}
          >
            <span className={styles.searchResultLocation}>
              {match.path}:{match.line}
            </span>
            <span className={styles.searchResultExcerpt}>{match.excerpt}</span>
          </button>
        ))}
      </>
    )
  }

  return (
    <div className={styles.filePane}>
      <div className={styles.searchBox}>
        <MagnifyingGlassIcon size={13} className={styles.searchIcon} />
        <input
          type="text"
          className={styles.searchInput}
          value={searchQuery}
          placeholder={t('codeViewer.searchPlaceholder')}
          aria-label={t('codeViewer.searchPlaceholder')}
          spellCheck={false}
          onChange={(event) => {
            const query = event.target.value
            setSearch({
              request: { sessionId, projectRoot: workspaceRootPath, query },
              outcome: { status: query.trim() ? 'loading' : 'idle' },
            })
          }}
        />
      </div>
      <div className={styles.treeScroll}>
        {searchQuery.trim() ? (
          search.outcome.status === 'loading' ? (
            <div className={styles.treeLoading} aria-busy="true">
              {t('codeViewer.treeLoading')}
            </div>
          ) : search.outcome.status === 'error' ? (
            <div className={styles.treeEmpty} role="alert">
              <Text tone="secondary">{translateAppErrorMessage(locale, search.outcome.error)}</Text>
            </div>
          ) : search.outcome.status === 'ready' ? (
            renderSearchResults(search.outcome.results)
          ) : null
        ) : rootOutcome?.status === 'error' ? (
          <div className={styles.treeEmpty} role="alert">
            <Text tone="secondary">{translateAppErrorMessage(locale, rootOutcome.error)}</Text>
          </div>
        ) : rootOutcome?.status === 'ready' ? (
          isEmpty(rootOutcome.entries) ? (
            <div className={styles.treeEmpty}>{t('codeViewer.emptyDirectory')}</div>
          ) : (
            renderEntryRows(rootOutcome.entries, 0)
          )
        ) : (
          <div className={styles.treeLoading} aria-busy="true">
            {t('codeViewer.treeLoading')}
          </div>
        )}
      </div>
    </div>
  )
}

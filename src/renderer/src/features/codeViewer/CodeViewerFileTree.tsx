import {
  type CSSProperties,
  Fragment,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import { CaretDownIcon, CaretRightIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'
import type {
  WorkspaceProjectContentSearchMatch,
  WorkspaceProjectDirectoryEntry,
} from '@velaros/ipc'
import { useMemoizedFn } from 'ahooks'

import { FileTypeIcon } from '@velaros-ai/ui/primitives/display/FileTypeIcon'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { isEmpty, toOptional } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import type { CodeViewerGitDecorations } from './codeViewerTypes'

import styles from '@/styles/features/CodeViewer.module.css'

const DirectoryListLimit = 600
const SearchEntriesLimit = 30
const SearchContentLimit = 40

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
  query: string
  entries: WorkspaceProjectDirectoryEntry[]
  matches: WorkspaceProjectContentSearchMatch[]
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

/** 纯读文件树：项目目录惰性展开 + 文件名/内容双通道搜索。 */
export function CodeViewerFileTree({
  sessionId,
  workspaceRootPath,
  selectedPath,
  gitDecorations,
  refreshKey,
  onOpenFile,
}: CodeViewerFileTreeProps): ReactElement {
  const { t } = useI18n()
  const timers = useTimerScope('CodeViewerFileTree')
  const [rootEntries, setRootEntries] = useState<Nullable<WorkspaceProjectDirectoryEntry[]>>(null)
  const [childrenByPath, setChildrenByPath] = useState<
    ReadonlyMap<string, WorkspaceProjectDirectoryEntry[]>
  >(() => new Map())
  const [expandedPaths, setExpandedPaths] = useState<ReadonlySet<string>>(() => new Set())
  const [treeError, setTreeError] = useState<Nullable<string>>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<Nullable<FileTreeSearchResults>>(null)
  const [isSearchPending, setIsSearchPending] = useState(false)
  const expandedPathsRef = useRef(expandedPaths)
  expandedPathsRef.current = expandedPaths
  const loadGeneration = useRef(0)

  const loadDirectory = useMemoizedFn(
    async (path: Nullable<string>): Promise<Nullable<WorkspaceProjectDirectoryEntry[]>> => {
      try {
        const result = Result.unwrap(
          await rendererIpc.project.listProjectDirectory({
            sessionId,
            projectRoot: workspaceRootPath,
            path: toOptional(path),
            limit: DirectoryListLimit,
          })
        )
        return sortDirectoryEntries(result.entries)
      } catch (error) {
        if (!path) setTreeError(AppError.from(error).message)
        return null
      }
    }
  )

  const reloadLoadedDirectories = useMemoizedFn(async (): Promise<void> => {
    const generation = ++loadGeneration.current
    setTreeError(null)
    const nextRoot = await loadDirectory(null)
    if (generation !== loadGeneration.current) return
    if (nextRoot) setRootEntries(nextRoot)

    const loadedPaths = [...expandedPathsRef.current]
    const loadedChildren = await Promise.all(
      loadedPaths.map(async (path) => [path, await loadDirectory(path)] as const)
    )
    if (generation !== loadGeneration.current) return
    setChildrenByPath((current) => {
      // 折叠目录的旧缓存失效，下次展开重新读取；展开状态与选中文件不变。
      const next = new Map<string, WorkspaceProjectDirectoryEntry[]>()
      for (const [path, entries] of loadedChildren) {
        if (entries) next.set(path, entries)
      }
      for (const path of expandedPathsRef.current) {
        if (!loadedPaths.includes(path) && current.has(path)) next.set(path, current.get(path)!)
      }
      return next
    })
  })

  useEffect(() => {
    const generation = ++loadGeneration.current
    setRootEntries(null)
    setChildrenByPath(new Map())
    setExpandedPaths(new Set())
    setTreeError(null)
    setSearchQuery('')
    setSearchResults(null)

    void loadDirectory(null).then((entries) => {
      if (entries && generation === loadGeneration.current) setRootEntries(entries)
    })
    return () => {
      loadGeneration.current++
    }
  }, [loadDirectory, workspaceRootPath])

  useEffect(() => {
    if (refreshKey <= 0) return

    void reloadLoadedDirectories()
  }, [refreshKey, reloadLoadedDirectories])

  useEffect(() => {
    const query = searchQuery.trim()
    if (!query) {
      setSearchResults(null)
      setIsSearchPending(false)
      return
    }

    setIsSearchPending(true)
    const timer = timers.after(250, () => {
      void (async () => {
        try {
          const [entriesResult, contentResult] = await Promise.all([
            rendererIpc.project.searchProjectEntries({
              sessionId,
              projectRoot: workspaceRootPath,
              query,
              limit: SearchEntriesLimit,
            }),
            rendererIpc.project.searchProjectContent({
              sessionId,
              projectRoot: workspaceRootPath,
              query,
              limit: SearchContentLimit,
              maxResultsPerFile: 3,
            }),
          ])
          setSearchResults({
            query,
            entries: entriesResult.ok ? entriesResult.data.entries : [],
            matches: contentResult.ok ? contentResult.data.matches : [],
          })
        } finally {
          setIsSearchPending(false)
        }
      })()
    })

    return () => {
      timer.cancel()
    }
  }, [searchQuery, sessionId, timers, workspaceRootPath])

  const toggleDirectory = useMemoizedFn(
    async (entry: WorkspaceProjectDirectoryEntry): Promise<void> => {
      const isExpanded = expandedPathsRef.current.has(entry.path)
      setExpandedPaths((current) => {
        const next = new Set(current)
        if (isExpanded) next.delete(entry.path)
        else next.add(entry.path)
        return next
      })

      if (isExpanded) return

      const generation = loadGeneration.current
      const entries = await loadDirectory(entry.path)
      if (!entries || generation !== loadGeneration.current) return

      setChildrenByPath((current) => {
        const next = new Map(current)
        next.set(entry.path, entries)
        return next
      })
    }
  )

  const renderEntryRows = (entries: WorkspaceProjectDirectoryEntry[], depth: number): ReactNode =>
    entries.map((entry) => {
      const isDirectory = entry.type === 'directory'
      const isExpanded = isDirectory && expandedPaths.has(entry.path)
      const children = isExpanded ? childrenByPath.get(entry.path) : undefined
      const gitStatus = gitDecorations.get(entry.path)

      return (
        <Fragment key={entry.path}>
          <button
            type="button"
            className={styles.treeRow}
            data-selected={!isDirectory && selectedPath === entry.path}
            data-git={gitStatus}
            data-ignored={!!entry.gitIgnored}
            style={{ '--code-viewer-tree-depth': depth } as CSSProperties}
            title={entry.path}
            onClick={() => {
              if (isDirectory) void toggleDirectory(entry)
              else onOpenFile(entry.path)
            }}
          >
            {isDirectory ? (
              isExpanded ? (
                <CaretDownIcon size={12} className={styles.treeCaret} />
              ) : (
                <CaretRightIcon size={12} className={styles.treeCaret} />
              )
            ) : (
              <FileTypeIcon fileName={entry.name} size={14} className={styles.treeFileIcon} />
            )}
            <span className={styles.treeName}>{entry.name}</span>
            {isDirectory && hasChangedDescendant(entry.path, gitDecorations) && (
              <span className={styles.treeDirtyDot} aria-hidden="true" />
            )}
          </button>
          {isExpanded &&
            (children ? (
              renderEntryRows(children, depth + 1)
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
            <FileTypeIcon fileName={entry.name} size={14} className={styles.treeFileIcon} />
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
          spellCheck={false}
          onChange={(event) => setSearchQuery(event.target.value)}
        />
      </div>
      <div className={styles.treeScroll}>
        {searchQuery.trim() ? (
          isSearchPending && !searchResults ? (
            <div className={styles.treeLoading} aria-busy="true">
              {t('codeViewer.treeLoading')}
            </div>
          ) : searchResults ? (
            renderSearchResults(searchResults)
          ) : null
        ) : treeError ? (
          <div className={styles.treeEmpty}>
            <Text tone="secondary">{treeError}</Text>
          </div>
        ) : rootEntries ? (
          isEmpty(rootEntries) ? (
            <div className={styles.treeEmpty}>{t('codeViewer.emptyDirectory')}</div>
          ) : (
            renderEntryRows(rootEntries, 0)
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

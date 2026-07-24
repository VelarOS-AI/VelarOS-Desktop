/**
 * 薄垂直切片：文件树 + 只读文件查看，走 `@velaros/workbench/host` 产品端口链路
 * （renderer → workbenchHost.kernel.project → preload 桥 → main 自建 fs 服务）。
 *
 * 这是链路证明件，不是终形：完整 FileTree（react-arborist 虚拟化 / git 装饰 / 增删改）随
 * surface 复活批装入后本组件退役；届时树状态归 packages/workbench 的 fileTree.model 驱动。
 */
import { type ReactElement, useCallback, useEffect, useState } from 'react'
import { CaretDownIcon, CaretRightIcon, FileIcon, FolderIcon } from '@phosphor-icons/react'

import type { WorkbenchDirectoryEntry, WorkbenchReadFileResult } from '@velaros/core/types'
import { Text } from '@velaros/ui'
import { workbenchHost } from '@velaros/workbench/host'

interface WorkbenchFilesPaneProps {
  projectRoot: string
}

interface OpenedFileView {
  result: WorkbenchReadFileResult
}

export function WorkbenchFilesPane({ projectRoot }: WorkbenchFilesPaneProps): ReactElement {
  const [rootEntries, setRootEntries] = useState<WorkbenchDirectoryEntry[]>([])
  const [childrenByPath, setChildrenByPath] = useState<Map<string, WorkbenchDirectoryEntry[]>>(
    () => new Map()
  )
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set())
  const [treeError, setTreeError] = useState<Nullable<string>>(null)
  const [selectedPath, setSelectedPath] = useState<Nullable<string>>(null)
  const [openedFile, setOpenedFile] = useState<Nullable<OpenedFileView>>(null)
  const [fileError, setFileError] = useState<Nullable<string>>(null)

  const loadDirectory = useCallback(
    async (path: string): Promise<Nullable<WorkbenchDirectoryEntry[]>> => {
      const result = await workbenchHost.kernel.project.listWorkbenchDirectory({
        projectRoot,
        path,
      })
      if (!result.ok) {
        setTreeError(result.error.message)
        return null
      }

      setTreeError(null)
      return result.data.entries
    },
    [projectRoot]
  )

  useEffect(() => {
    let disposed = false
    setRootEntries([])
    setChildrenByPath(new Map())
    setExpandedPaths(new Set())
    setSelectedPath(null)
    setOpenedFile(null)
    setFileError(null)

    void loadDirectory('.').then((entries) => {
      if (!disposed && entries) setRootEntries(entries)
    })

    return () => {
      disposed = true
    }
  }, [loadDirectory])

  const toggleDirectory = useCallback(
    (entry: WorkbenchDirectoryEntry) => {
      const isExpanded = expandedPaths.has(entry.path)
      const nextExpanded = new Set(expandedPaths)
      if (isExpanded) {
        nextExpanded.delete(entry.path)
        setExpandedPaths(nextExpanded)
        return
      }

      nextExpanded.add(entry.path)
      setExpandedPaths(nextExpanded)
      if (childrenByPath.has(entry.path)) return

      void loadDirectory(entry.path).then((entries) => {
        if (!entries) return

        setChildrenByPath((previous) => {
          const next = new Map(previous)
          next.set(entry.path, entries)
          return next
        })
      })
    },
    [childrenByPath, expandedPaths, loadDirectory]
  )

  const openFile = useCallback(
    (entry: WorkbenchDirectoryEntry) => {
      setSelectedPath(entry.path)
      void workbenchHost.kernel.project
        .readWorkbenchFile({ projectRoot, path: entry.path })
        .then((result) => {
          if (result.ok) {
            setOpenedFile({ result: result.data })
            setFileError(null)
          } else {
            setOpenedFile(null)
            setFileError(result.error.message)
          }
        })
    },
    [projectRoot]
  )

  return (
    <div className="workbench-files-pane">
      <aside className="workbench-files-pane__tree" aria-label="项目文件树">
        {treeError ? (
          <Text tone="caption" className="workbench-files-pane__error">
            {treeError}
          </Text>
        ) : (
          <FileTreeLevel
            entries={rootEntries}
            depth={0}
            expandedPaths={expandedPaths}
            childrenByPath={childrenByPath}
            selectedPath={selectedPath}
            onToggleDirectory={toggleDirectory}
            onOpenFile={openFile}
          />
        )}
      </aside>
      <section className="workbench-files-pane__viewer">
        {openedFile ? (
          <>
            <header className="workbench-files-pane__viewer-header">
              <Text tone="caption" truncate>
                {openedFile.result.path}
                {openedFile.result.truncated ? '（已截断预览）' : ''}
              </Text>
            </header>
            <pre className="workbench-files-pane__code">{openedFile.result.content}</pre>
          </>
        ) : (
          <div className="workbench-files-pane__viewer-empty">
            <Text tone="caption">{fileError ?? '在左侧选择一个文件查看内容。'}</Text>
          </div>
        )}
      </section>
    </div>
  )
}

interface FileTreeLevelProps {
  entries: WorkbenchDirectoryEntry[]
  depth: number
  expandedPaths: ReadonlySet<string>
  childrenByPath: ReadonlyMap<string, WorkbenchDirectoryEntry[]>
  selectedPath: Nullable<string>
  onToggleDirectory: (entry: WorkbenchDirectoryEntry) => void
  onOpenFile: (entry: WorkbenchDirectoryEntry) => void
}

function FileTreeLevel({
  entries,
  depth,
  expandedPaths,
  childrenByPath,
  selectedPath,
  onToggleDirectory,
  onOpenFile,
}: FileTreeLevelProps): ReactElement {
  return (
    <ul className="workbench-files-pane__level" role={depth === 0 ? 'tree' : 'group'}>
      {entries.map((entry) => {
        const isDirectory = entry.type === 'directory'
        const isExpanded = isDirectory && expandedPaths.has(entry.path)
        return (
          <li key={entry.path} role="treeitem" aria-expanded={isDirectory ? isExpanded : undefined}>
            <button
              type="button"
              className={
                entry.path === selectedPath
                  ? 'workbench-files-pane__row workbench-files-pane__row--selected'
                  : 'workbench-files-pane__row'
              }
              style={{ paddingLeft: `${8 + depth * 14}px` }}
              onClick={() => (isDirectory ? onToggleDirectory(entry) : onOpenFile(entry))}
            >
              {isDirectory ? (
                isExpanded ? (
                  <CaretDownIcon size={12} />
                ) : (
                  <CaretRightIcon size={12} />
                )
              ) : (
                <span className="workbench-files-pane__caret-placeholder" />
              )}
              {isDirectory ? <FolderIcon size={14} /> : <FileIcon size={14} />}
              <span className="workbench-files-pane__row-name">{entry.name}</span>
            </button>
            {isExpanded ? (
              <FileTreeLevel
                entries={childrenByPath.get(entry.path) ?? []}
                depth={depth + 1}
                expandedPaths={expandedPaths}
                childrenByPath={childrenByPath}
                selectedPath={selectedPath}
                onToggleDirectory={onToggleDirectory}
                onOpenFile={onOpenFile}
              />
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

import { type MouseEvent, type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type NodeApi, type NodeRendererProps, Tree, type TreeApi } from 'react-arborist'

import type { WorkbenchDirectoryEntry } from '@shared/types'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import { FileTreeRow } from '@/features/workbench/components/files/FileTreeRow'
import {
  buildTreeNodes,
  createOpenState,
  DEFAULT_TREE_WIDTH,
  type FileTreeNodeData,
  getDefaultCreateName,
  ROW_HEIGHT,
  TREE_INDENT,
} from '@/features/workbench/models/files/fileTree.model'
import type { WorkbenchGitDecorationMap } from '@/features/workbench/models/git/workbenchGitModel'
import { isWorkbenchTreeRoot, ROOT_PATH } from '@/features/workbench/models/shared/workbenchUtils'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

/** @deprecated 新代码请使用 {@link FileTreeNodeData}；此类型仅保留给现有导入。 */
export type WorkbenchFileTreeNodeData = FileTreeNodeData

export type WorkbenchFileTreeApi = TreeApi<FileTreeNodeData>

interface WorkbenchFileTreeProps {
  entries: WorkbenchDirectoryEntry[]
  selectedPath: Nullable<string>
  expandedPaths: Set<string>
  childrenByPath: Map<string, WorkbenchDirectoryEntry[]>
  gitDecorations: WorkbenchGitDecorationMap
  searchTerm?: string
  isMutatingTree: boolean
  onTreeApiChange?: (api: Nullable<WorkbenchFileTreeApi>) => void
  onSetDirectoryOpen: (path: string, open: boolean) => void
  onSelectEntryPath: (path: Nullable<string>) => void
  onSelectFile: (path: string) => void
  onContextMenuEntry: (entry: WorkbenchDirectoryEntry, event: MouseEvent) => void
  onCreateEntry: (
    type: WorkbenchDirectoryEntry['type'],
    parentEntry: Nullable<WorkbenchDirectoryEntry>,
    name: string
  ) => Promise<Nullable<WorkbenchDirectoryEntry>>
  onRenameEntry: (
    entry: WorkbenchDirectoryEntry,
    name: string
  ) => Promise<Nullable<WorkbenchDirectoryEntry>>
  onDeleteEntries: (entries: WorkbenchDirectoryEntry[]) => Promise<void>
  onMoveEntries: (
    entries: WorkbenchDirectoryEntry[],
    parentEntry: Nullable<WorkbenchDirectoryEntry>,
    index: number
  ) => Promise<void>
}

function useElementSize(): [
  (node: Nullable<HTMLDivElement>) => void,
  { width: number; height: number },
] {
  const [node, setNode] = useState<Nullable<HTMLDivElement>>(null)
  const [size, setSize] = useState({ width: DEFAULT_TREE_WIDTH, height: 1 })

  useEffect(() => {
    if (!node) {
      return
    }

    const updateSize = (): void => {
      const nextRect = node.getBoundingClientRect()
      setSize({
        width: Math.max(1, nextRect.width),
        height: Math.max(1, nextRect.height),
      })
    }
    updateSize()

    const resizeObserver = new ResizeObserver(updateSize)
    resizeObserver.observe(node)
    return () => resizeObserver.disconnect()
  }, [node])

  return [setNode, size]
}

export function WorkbenchFileTree({
  entries,
  selectedPath,
  expandedPaths,
  childrenByPath,
  gitDecorations,
  searchTerm = '',
  isMutatingTree,
  onTreeApiChange,
  onSetDirectoryOpen,
  onSelectEntryPath,
  onSelectFile,
  onContextMenuEntry,
  onCreateEntry,
  onRenameEntry,
  onDeleteEntries,
  onMoveEntries,
}: WorkbenchFileTreeProps): ReactElement {
  const treeRef = useRef<WorkbenchFileTreeApi>(null)
  const selectionOriginRef = useRef<'tree'>(null)
  const syncingOpenStateRef = useRef(false)
  const [setTreeShell, treeSize] = useElementSize()
  const treeData = useMemo(() => buildTreeNodes(entries, childrenByPath), [childrenByPath, entries])
  const initialOpenState = useMemo(() => createOpenState(expandedPaths), [expandedPaths])

  const onTreeApiChangeLatest = useLatest(onTreeApiChange)
  const onSetDirectoryOpenLatest = useLatest(onSetDirectoryOpen)
  const onSelectEntryPathLatest = useLatest(onSelectEntryPath)
  const onSelectFileLatest = useLatest(onSelectFile)
  const onContextMenuEntryLatest = useLatest(onContextMenuEntry)
  const onCreateEntryLatest = useLatest(onCreateEntry)
  const onRenameEntryLatest = useLatest(onRenameEntry)
  const onDeleteEntriesLatest = useLatest(onDeleteEntries)
  const onMoveEntriesLatest = useLatest(onMoveEntries)

  const setTreeRef = useCallback((api: LooseOptional<WorkbenchFileTreeApi>): void => {
    treeRef.current = (isPresent(api) ? api : null)
    onTreeApiChangeLatest.current?.((isPresent(api) ? api : null))
  }, [])

  useEffect(() => {
    const tree = treeRef.current
    if (!tree) {
      return
    }

    syncingOpenStateRef.current = true
    try {
      tree.visibleNodes.forEach((node) => {
        if (node.data.entry.type === 'directory' && node.isOpen && !expandedPaths.has(node.id)) {
          tree.close(node.id)
        }
      })
      expandedPaths.forEach((path) => tree.open(path))
    } finally {
      syncingOpenStateRef.current = false
    }
  }, [expandedPaths, treeData])

  useEffect(() => {
    const tree = treeRef.current
    if (!tree) {
      return
    }

    if (selectionOriginRef.current === 'tree') {
      selectionOriginRef.current = null
      return
    }

    if (selectedPath) {
      if (tree.get(selectedPath)) {
        tree.select(selectedPath, { focus: false })
      }
      return
    }

    tree.deselectAll()
  }, [selectedPath])

  const handleTreeContextMenuEntry = useMemoizedFn(
    (entry: WorkbenchDirectoryEntry, event: MouseEvent): void => {
      onContextMenuEntryLatest.current(entry, event)
    }
  )

  const handleTreeActivate = useMemoizedFn((node: NodeApi<WorkbenchFileTreeNodeData>): void => {
    if (node.data.entry.type === 'directory') {
      if (isWorkbenchTreeRoot(node.data.entry)) {
        onSelectEntryPathLatest.current(ROOT_PATH)
        return
      }
      node.toggle()
      return
    }

    onSelectFileLatest.current(node.data.entry.path)
  })

  const handleTreeSelect = useMemoizedFn((nodes: Array<NodeApi<WorkbenchFileTreeNodeData>>): void => {
    selectionOriginRef.current = 'tree'
    onSelectEntryPathLatest.current((<T,>(value: T) => (isPresent(value) ? value : null))(nodes.at(-1)?.data.entry.path))
  })

  const handleTreeToggle = useMemoizedFn((id: string): void => {
    if (syncingOpenStateRef.current) {
      return
    }

    const tree = treeRef.current
    const node = tree?.get(id)
    if (!node || node.data.entry.type !== 'directory') {
      return
    }

    if (id === ROOT_PATH && !node.isOpen) {
      syncingOpenStateRef.current = true
      try {
        tree?.open(ROOT_PATH)
      } finally {
        syncingOpenStateRef.current = false
      }
      return
    }

    onSetDirectoryOpenLatest.current(id, node.isOpen)
  })

  const handleTreeCreate = useMemoizedFn(
    async ({
      parentNode,
      type,
    }: {
      parentNode?: LooseOptional<NodeApi<WorkbenchFileTreeNodeData>>
      type: 'internal' | 'leaf'
    }): Promise<Nullable<{ id: string }>> => {
      const parentEntry = (isPresent(parentNode?.data.entry) ? parentNode?.data.entry : null)
      const entryType = type === 'internal' ? 'directory' : 'file'
      const createdEntry = await onCreateEntryLatest.current(
        entryType,
        parentEntry,
        getDefaultCreateName(entryType, parentEntry, childrenByPath)
      )

      return createdEntry ? { id: createdEntry.path } : null
    }
  )

  const handleTreeRename = useMemoizedFn(
    async ({
      node,
      name,
    }: {
      node: NodeApi<WorkbenchFileTreeNodeData>
      name: string
    }): Promise<void> => {
      await onRenameEntryLatest.current(node.data.entry, name)
    }
  )

  const handleTreeDelete = useMemoizedFn(
    async ({ nodes }: { nodes: Array<NodeApi<WorkbenchFileTreeNodeData>> }): Promise<void> => {
      await onDeleteEntriesLatest.current(nodes.map((item) => item.data.entry))
    }
  )

  const handleTreeMove = useMemoizedFn(
    async ({
      dragNodes,
      parentNode,
      index,
    }: {
      dragNodes: Array<NodeApi<WorkbenchFileTreeNodeData>>
      parentNode?: LooseOptional<NodeApi<WorkbenchFileTreeNodeData>>
      index: number
    }): Promise<void> => {
      await onMoveEntriesLatest.current(
        dragNodes.map((dragNode) => dragNode.data.entry),
        (isPresent(parentNode?.data.entry) ? parentNode?.data.entry : null),
        index
      )
    }
  )

  const renderTreeNode = useCallback(
    (props: NodeRendererProps<WorkbenchFileTreeNodeData>) => (
      <FileTreeRow
        {...props}
        expandedPaths={expandedPaths}
        gitDecorations={gitDecorations}
        isMutatingTree={isMutatingTree}
        onContextMenuEntry={handleTreeContextMenuEntry}
      />
    ),
    [expandedPaths, gitDecorations, handleTreeContextMenuEntry, isMutatingTree]
  )

  return (
    <div ref={setTreeShell} className={styles.arboristTreeShell}>
      <Tree<WorkbenchFileTreeNodeData>
        ref={setTreeRef}
        data={treeData}
        idAccessor="id"
        childrenAccessor="children"
        rowHeight={ROW_HEIGHT}
        overscanCount={18}
        indent={TREE_INDENT}
        width={treeSize.width}
        height={treeSize.height}
        initialOpenState={initialOpenState}
        disableEdit={(data) => isMutatingTree || data.entry.path === ROOT_PATH}
        disableDrag={(data) => isMutatingTree || data.entry.path === ROOT_PATH}
        disableDrop={({ parentNode, dragNodes }) => {
          if (isMutatingTree || !parentNode || parentNode.data.entry.type !== 'directory') {
            return true
          }

          return dragNodes.some(
            (dragNode) =>
              parentNode.id === dragNode.id || parentNode.id.startsWith(`${dragNode.id}/`)
          )
        }}
        searchTerm={searchTerm}
        searchMatch={(node, term) => {
          const normalizedTerm = term.trim().toLowerCase()
          if (!normalizedTerm) {
            return true
          }

          return (
            node.data.name.toLowerCase().includes(normalizedTerm) ||
            node.data.entry.path.toLowerCase().includes(normalizedTerm)
          )
        }}
        onActivate={handleTreeActivate}
        onSelect={handleTreeSelect}
        onToggle={handleTreeToggle}
        onCreate={handleTreeCreate}
        onRename={handleTreeRename}
        onDelete={handleTreeDelete}
        onMove={handleTreeMove}
        className={styles.arboristTreeList}
        rowClassName={styles.arboristTreeVirtualRow}
      >
        {renderTreeNode}
      </Tree>
    </div>
  )
}

export function createWorkbenchTreeEntry(
  tree: Nullable<WorkbenchFileTreeApi>,
  type: WorkbenchDirectoryEntry['type']
): void {
  if (type === 'directory') {
    void tree?.create({ type: 'internal' })
    return
  }

  void tree?.create({ type: 'leaf' })
}

export function renameSelectedWorkbenchTreeEntry(tree: Nullable<WorkbenchFileTreeApi>): void {
  const node = tree?.mostRecentNode
  if (!node || node.data.entry.path === ROOT_PATH) {
    return
  }

  void tree?.edit(node)
}

export function deleteSelectedWorkbenchTreeEntries(tree: Nullable<WorkbenchFileTreeApi>): void {
  if (!tree) {
    return
  }

  const selectedIds = [...tree.selectedIds].filter((id) => id !== ROOT_PATH)
  if (selectedIds.isEmpty) {
    return
  }

  void tree.delete(selectedIds)
}

export function openAllWorkbenchTreeEntries(
  tree: Nullable<WorkbenchFileTreeApi>,
  onSetDirectoryOpen: (path: string, open: boolean) => void
): void {
  if (!tree) {
    return
  }

  tree.openAll()
  tree.visibleNodes
    .filter((node) => node.data.entry.type === 'directory')
    .forEach((node) => onSetDirectoryOpen(node.id, true))
}

export function closeAllWorkbenchTreeEntries(
  tree: Nullable<WorkbenchFileTreeApi>,
  expandedPaths: Set<string>,
  onSetDirectoryOpen: (path: string, open: boolean) => void
): void {
  tree?.closeAll()
  void tree?.open(ROOT_PATH)
  expandedPaths.forEach((path) => {
    if (path !== ROOT_PATH) {
      onSetDirectoryOpen(path, false)
    }
  })
}

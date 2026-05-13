import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
} from 'react'
import { useLatest, useMemoizedFn } from '@/hooks/generic'
import { CaretDownIcon, CaretRightIcon, FolderIcon, FolderOpenIcon } from '@phosphor-icons/react'
import { Tree, type NodeApi, type NodeRendererProps, type TreeApi } from 'react-arborist'
import type { WorkbenchDirectoryEntry } from '@shared/types'
import { FileTypeIcon, IconButton, Input, Text } from '@velaros/ui-foundation'
import { StyleUtils } from '@/utils/style/style.utils'
import { getFilePresentationKind } from '@/utils/workspace/fileTypePresentation.utils'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import type { WorkbenchGitDecorationMap } from '@/features/workbench/models/git/workbenchGitModel'
import { ROOT_PATH, isWorkbenchTreeRoot } from '@/features/workbench/models/shared/workbenchUtils'

const cx = StyleUtils.bindCx(styles)
const ROW_HEIGHT = 23
const TREE_INDENT = 16
/** Extra inset after arborist indent; trimmed by {@link TREE_ROW_CONTENT_LEFT_TRIM_PX} toward panel edge. */
const TREE_ROW_SIDE_GUTTER = 4
const TREE_ROW_ROOT_SIDE_GUTTER = 2
/** Pull directory rows further left (subtract from leading gutter only; trailing gutter unchanged). */
const TREE_ROW_CONTENT_LEFT_TRIM_PX = 4
const DEFAULT_TREE_WIDTH = 280

export interface WorkbenchFileTreeNodeData {
  id: string
  name: string
  entry: WorkbenchDirectoryEntry
  children?: WorkbenchFileTreeNodeData[]
}

export type WorkbenchFileTreeApi = TreeApi<WorkbenchFileTreeNodeData>

interface WorkbenchFileTreeProps {
  entries: WorkbenchDirectoryEntry[]
  selectedPath: string | null
  expandedPaths: Set<string>
  childrenByPath: Map<string, WorkbenchDirectoryEntry[]>
  gitDecorations: WorkbenchGitDecorationMap
  searchTerm?: string
  isMutatingTree: boolean
  onTreeApiChange?: (api: WorkbenchFileTreeApi | null) => void
  onSetDirectoryOpen: (path: string, open: boolean) => void
  onSelectEntryPath: (path: string | null) => void
  onSelectFile: (path: string) => void
  onContextMenuEntry: (entry: WorkbenchDirectoryEntry, event: MouseEvent) => void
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
}

interface TreeNodeRendererExtraProps {
  expandedPaths: Set<string>
  gitDecorations: WorkbenchGitDecorationMap
  isMutatingTree: boolean
  onContextMenuEntry: (entry: WorkbenchDirectoryEntry, event: MouseEvent) => void
}

/** arborist passes inline `paddingLeft` indent — merge horizontal gutters vs panel chrome. */
function arboristTreeRowOuterStyle(
  style: CSSProperties | undefined,
  entry: Pick<WorkbenchDirectoryEntry, 'path'>
): CSSProperties {
  const base = style ?? {}
  const indent =
    typeof base.paddingLeft === 'number'
      ? base.paddingLeft
      : Number.parseFloat(String(base.paddingLeft ?? '0')) || 0

  const rawLeading = isWorkbenchTreeRoot(entry) ? TREE_ROW_ROOT_SIDE_GUTTER : TREE_ROW_SIDE_GUTTER
  const leadingGutter = Math.max(0, rawLeading - TREE_ROW_CONTENT_LEFT_TRIM_PX)

  return {
    ...base,
    paddingLeft: indent + leadingGutter,
    paddingRight: TREE_ROW_SIDE_GUTTER,
  }
}

function buildTreeNodes(
  entries: WorkbenchDirectoryEntry[],
  childrenByPath: Map<string, WorkbenchDirectoryEntry[]>
): WorkbenchFileTreeNodeData[] {
  return entries.map((entry) => {
    const isDirectory = entry.type === 'directory'
    const childEntries = isDirectory ? (childrenByPath.get(entry.path) ?? []) : []

    return {
      id: entry.path,
      name: entry.name,
      entry,
      children: isDirectory ? buildTreeNodes(childEntries, childrenByPath) : undefined,
    }
  })
}

function createOpenState(expandedPaths: Set<string>): Record<string, boolean> {
  const openState: Record<string, boolean> = {}
  expandedPaths.forEach((path) => {
    openState[path] = true
  })
  return openState
}

function useElementSize(): [
  (node: HTMLDivElement | null) => void,
  { width: number; height: number },
] {
  const [node, setNode] = useState<HTMLDivElement | null>(null)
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

function getDefaultCreateName(
  type: WorkbenchDirectoryEntry['type'],
  parentEntry: WorkbenchDirectoryEntry | null,
  childrenByPath: Map<string, WorkbenchDirectoryEntry[]>
): string {
  const parentPath = parentEntry?.path ?? ROOT_PATH
  const siblingNames = new Set((childrenByPath.get(parentPath) ?? []).map((entry) => entry.name))
  const baseName = type === 'file' ? 'untitled' : 'new-folder'
  const extension = type === 'file' ? '.txt' : ''
  const firstName = `${baseName}${extension}`

  if (!siblingNames.has(firstName)) {
    return firstName
  }

  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${baseName}-${index}${extension}`
    if (!siblingNames.has(candidate)) {
      return candidate
    }
  }

  return `${baseName}-${Date.now()}${extension}`
}

function WorkbenchTreeNode({
  expandedPaths,
  gitDecorations,
  isMutatingTree,
  node,
  onContextMenuEntry,
  style,
  dragHandle,
}: NodeRendererProps<WorkbenchFileTreeNodeData> & TreeNodeRendererExtraProps): ReactElement {
  const inputRef = useRef<HTMLInputElement>(null)
  const entry = node.data.entry
  const canExpandDirectory = entry.type === 'directory' && entry.hasChildren
  /** Project root stays expanded; hide caret and non-toggle activate. */
  const showExpandDisclosure = canExpandDirectory && !isWorkbenchTreeRoot(entry)
  const expanded = canExpandDirectory && expandedPaths.has(entry.path)
  const gitDecoration = gitDecorations.get(entry.path)
  const isGitIgnored = entry.gitIgnored === true
  const fileKind = entry.type === 'file' ? getFilePresentationKind({ fileName: entry.name }) : null

  useEffect(() => {
    if (!node.isEditing) {
      return
    }

    inputRef.current?.focus()
    inputRef.current?.select()
  }, [node.isEditing])

  function submitEdit(): void {
    const nextName = inputRef.current?.value ?? ''
    node.submit(nextName)
  }

  function handleEditKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      node.reset()
      return
    }

    if (event.key === 'Enter') {
      event.preventDefault()
      submitEdit()
    }
  }

  return (
    <div
      ref={dragHandle}
      className={cx(
        'treeRow',
        'arboristTreeRow',
        node.isSelected && 'treeRowSelected',
        node.isFocused && 'arboristTreeRowFocused',
        node.isDragging && 'arboristTreeRowDragging',
        node.willReceiveDrop && 'arboristTreeRowDropTarget',
        isGitIgnored && 'treeRowIgnored'
      )}
      data-tree-path={entry.path}
      data-tree-kind={entry.type}
      style={arboristTreeRowOuterStyle(style, entry)}
      onContextMenu={(event) => onContextMenuEntry(entry, event)}
    >
      {entry.type === 'directory' ? (
        <>
          {showExpandDisclosure ? (
            <IconButton
              type="button"
              size="icon-sm"
              className={styles.treeDisclosureButton}
              label={expanded ? 'Collapse folder' : 'Expand folder'}
              title={expanded ? 'Collapse folder' : 'Expand folder'}
              disabled={isMutatingTree}
              onClick={(event) => {
                event.stopPropagation()
                node.toggle()
              }}
            >
              {expanded ? <CaretDownIcon size={13} /> : <CaretRightIcon size={13} />}
            </IconButton>
          ) : isWorkbenchTreeRoot(entry) ? null : (
            <span className={styles.treeSpacer} />
          )}
          <span className={styles.treeFolderIcon}>
            {expanded ? (
              <FolderOpenIcon size={15} weight="duotone" />
            ) : (
              <FolderIcon size={15} weight="duotone" />
            )}
          </span>
        </>
      ) : (
        <>
          <span className={styles.treeSpacer} />
          <span className={styles.treeFileIcon} data-kind={fileKind}>
            <FileTypeIcon fileName={entry.name} size={15} />
          </span>
        </>
      )}
      {node.isEditing ? (
        <Input
          ref={inputRef}
          variant="ghost"
          size="sm"
          className={styles.treeInlineInput}
          defaultValue={entry.name}
          disabled={isMutatingTree}
          onBlur={() => node.reset()}
          onKeyDown={handleEditKeyDown}
          onMouseDown={(event) => event.stopPropagation()}
        />
      ) : (
        <Text
          truncate
          className={styles.treeName}
          data-git-tone={entry.type === 'file' ? gitDecoration?.tone : undefined}
        >
          {entry.name}
        </Text>
      )}
    </div>
  )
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
  const treeRef = useRef<WorkbenchFileTreeApi | null>(null)
  const selectionOriginRef = useRef<'tree' | null>(null)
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

  const setTreeRef = useCallback((api: WorkbenchFileTreeApi | null | undefined): void => {
    treeRef.current = api ?? null
    onTreeApiChangeLatest.current?.(api ?? null)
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

  const handleTreeSelect = useMemoizedFn((nodes: NodeApi<WorkbenchFileTreeNodeData>[]): void => {
    selectionOriginRef.current = 'tree'
    onSelectEntryPathLatest.current(nodes.at(-1)?.data.entry.path ?? null)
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
      parentNode?: NodeApi<WorkbenchFileTreeNodeData> | null
      type: 'internal' | 'leaf'
    }): Promise<{ id: string } | null> => {
      const parentEntry = parentNode?.data.entry ?? null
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
    async ({ nodes }: { nodes: NodeApi<WorkbenchFileTreeNodeData>[] }): Promise<void> => {
      await onDeleteEntriesLatest.current(nodes.map((item) => item.data.entry))
    }
  )

  const handleTreeMove = useMemoizedFn(
    async ({
      dragNodes,
      parentNode,
      index,
    }: {
      dragNodes: NodeApi<WorkbenchFileTreeNodeData>[]
      parentNode?: NodeApi<WorkbenchFileTreeNodeData> | null
      index: number
    }): Promise<void> => {
      await onMoveEntriesLatest.current(
        dragNodes.map((dragNode) => dragNode.data.entry),
        parentNode?.data.entry ?? null,
        index
      )
    }
  )

  const renderTreeNode = useCallback(
    (props: NodeRendererProps<WorkbenchFileTreeNodeData>) => (
      <WorkbenchTreeNode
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
  tree: WorkbenchFileTreeApi | null,
  type: WorkbenchDirectoryEntry['type']
): void {
  if (type === 'directory') {
    void tree?.create({ type: 'internal' })
    return
  }

  void tree?.create({ type: 'leaf' })
}

export function renameSelectedWorkbenchTreeEntry(tree: WorkbenchFileTreeApi | null): void {
  const node = tree?.mostRecentNode
  if (!node || node.data.entry.path === ROOT_PATH) {
    return
  }

  void tree?.edit(node)
}

export function deleteSelectedWorkbenchTreeEntries(tree: WorkbenchFileTreeApi | null): void {
  if (!tree) {
    return
  }

  const selectedIds = [...tree.selectedIds].filter((id) => id !== ROOT_PATH)
  if (!selectedIds.length) {
    return
  }

  void tree.delete(selectedIds)
}

export function openAllWorkbenchTreeEntries(
  tree: WorkbenchFileTreeApi | null,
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
  tree: WorkbenchFileTreeApi | null,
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

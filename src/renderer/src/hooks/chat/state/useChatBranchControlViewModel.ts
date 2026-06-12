import { type MouseEvent, type RefObject, useEffect, useMemo, useRef, useState } from 'react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import type { ConversationBranch } from '@hooks/chat/runtime/models/chatTypes'
import {
  isTimeTraveling,
} from '@hooks/chat/state/session/conversationCheckpoints.pure'
import { getBranchDisplayName } from '@hooks/chat/state/session/sessionBranches.pure'
import {
  buildSessionBranchTree,
  resolveBranchCheckpoints,
  type SessionBranchTreeNode,
} from '@hooks/chat/state/session/sessionBranchTree.pure'
import {
  resolveHistoryCheckpointTravelOptions,
  resolveHistoryControlCapabilities,
} from '@utils/chat/chatBranchControl.utils'
import { buildStructureTreeLayout } from '@/components/tree/structureTreeLayout.pure'

export type NamePromptState =
  | { kind: 'create'; sourceBranchId: string }
  | { kind: 'rename'; branchId: string; initialName: string }

export interface BranchContextMenuState {
  branchId: string
  x: number
  y: number
}

function toLayoutInput(node: SessionBranchTreeNode): {
  id: string
  data: SessionBranchTreeNode
  children: Array<ReturnType<typeof toLayoutInput>>
} {
  return {
    id: node.branch.id,
    data: node,
    children: node.children.map(toLayoutInput),
  }
}

function isOverlayTarget(target: Nullable<EventTarget>, menuRef: Nullable<HTMLDivElement>): boolean {
  if (!(target instanceof Node)) return false
  return !!menuRef?.contains(target)
}

export interface UseChatBranchControlViewModelReturn {
  visible: boolean
  currentSession: ReturnType<typeof useChat>['currentSession']
  open: boolean
  setOpen: (open: boolean) => void
  restoreFiles: boolean
  setRestoreFiles: (value: boolean) => void
  canToggleRestoreFiles: boolean
  showRestoreFilesControl: boolean
  selectedBranchId: Nullable<string>
  contextMenu: Nullable<BranchContextMenuState>
  setContextMenu: (state: Nullable<BranchContextMenuState>) => void
  namePrompt: Nullable<NamePromptState>
  setNamePrompt: (state: Nullable<NamePromptState>) => void
  nameDraft: string
  setNameDraft: (value: string) => void
  contextMenuRef: RefObject<Nullable<HTMLDivElement>>
  namePromptRef: RefObject<Nullable<HTMLDivElement>>
  branches: ReturnType<typeof useChat>['currentSession']['branches']
  showBranches: boolean
  detailBranchId: Nullable<string>
  showTimeline: boolean
  selectedBranch: Nullable<ConversationBranch>
  isSelectedActive: boolean
  selectedTimeline: Nullable<ReturnType<typeof resolveBranchCheckpoints>>
  branchTree: ReturnType<typeof buildSessionBranchTree>
  treeLayout: ReturnType<typeof buildStructureTreeLayout>
  locked: boolean
  traveling: boolean
  timelineInteractive: boolean
  contextBranch: Nullable<ConversationBranch>
  options: { restoreFiles: boolean }
  run: (action: () => Promise<void>) => void
  handleSelectBranchNode: (branchId: string) => void
  openContextMenu: (branchId: string, event: MouseEvent<SVGGElement>) => void
  openCreatePrompt: (sourceBranchId: string) => void
  openRenamePrompt: (branch: ConversationBranch) => void
  submitNamePrompt: () => void
  preventPopoverDismiss: (event: Event) => void
  travelToHead: ReturnType<typeof useChat>['travelToHead']
  travelToCheckpoint: ReturnType<typeof useChat>['travelToCheckpoint']
  switchSessionBranch: ReturnType<typeof useChat>['sessionBranchActions']['switchSessionBranch']
  deleteSessionBranch: ReturnType<typeof useChat>['sessionBranchActions']['deleteSessionBranch']
}

interface UseChatBranchControlViewModelOptions {
  initialOpen?: boolean
}

export function useChatBranchControlViewModel({
  initialOpen = false,
}: UseChatBranchControlViewModelOptions = {}): UseChatBranchControlViewModelReturn {
  const {
    currentSession,
    isStreaming,
    runtime,
    travelToHead,
    travelToCheckpoint,
    sessionBranchActions,
  } = useChat()
  const {
    createSessionBranch,
    switchSessionBranch,
    renameSessionBranch,
    deleteSessionBranch,
  } = sessionBranchActions
  const historyCapabilities = resolveHistoryControlCapabilities(currentSession)

  const [open, setOpen] = useState(initialOpen)
  const [restoreFiles, setRestoreFiles] = useState(
    resolveHistoryCheckpointTravelOptions(currentSession).restoreFiles
  )
  const [selectedBranchId, setSelectedBranchId] = useState<Nullable<string>>(null)
  const [contextMenu, setContextMenu] = useState<Nullable<BranchContextMenuState>>(null)
  const [namePrompt, setNamePrompt] = useState<Nullable<NamePromptState>>(null)
  const [nameDraft, setNameDraft] = useState('')
  const contextMenuRef = useRef<HTMLDivElement>(null)
  const namePromptRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setSelectedBranchId(null)
  }, [currentSession.id])

  useEffect(() => {
    setRestoreFiles(resolveHistoryCheckpointTravelOptions(currentSession).restoreFiles)
  }, [currentSession.id, currentSession.space])

  useEffect(() => {
    if (!open) {
      setSelectedBranchId(null)
      setContextMenu(null)
      setNamePrompt(null)
    }
  }, [open])

  useEffect(() => {
    if (!contextMenu) return
    const dismissPointer = (event: Event): void => {
      if (!(event instanceof PointerEvent) || event.button !== 0) return
      if (isOverlayTarget(event.target, contextMenuRef.current)) return
      if (namePromptRef.current?.contains(event.target as Node)) return
      setContextMenu(null)
    }
    const dismissScroll = (): void => setContextMenu(null)
    window.addEventListener('pointerdown', dismissPointer)
    window.addEventListener('scroll', dismissScroll, true)
    return () => {
      window.removeEventListener('pointerdown', dismissPointer)
      window.removeEventListener('scroll', dismissScroll, true)
    }
  }, [contextMenu])

  const branches = currentSession.branches
  const showBranches = historyCapabilities.showBranchTree
  const detailBranchId = showBranches ? selectedBranchId : currentSession.activeBranchId
  const showTimeline = historyCapabilities.showTimeline && isPresent(detailBranchId)
  const selectedBranch = useMemo(
    () =>
      detailBranchId
        ? toNullable(branches.find((branch) => branch.id === detailBranchId))
        : null,
    [branches, detailBranchId]
  )
  const isSelectedActive = detailBranchId === currentSession.activeBranchId
  const selectedTimeline = useMemo(
    () => (detailBranchId ? resolveBranchCheckpoints(currentSession, detailBranchId) : null),
    [currentSession, detailBranchId]
  )
  const branchTree = useMemo(() => buildSessionBranchTree(branches), [branches])
  const treeLayout = useMemo(
    () =>
      buildStructureTreeLayout(branchTree.map(toLayoutInput), {
        horizontalSpacing: 22,
        verticalSpacing: 30,
        padding: 10,
        nodeRadius: 5,
      }),
    [branchTree]
  )

  const locked =
    isStreaming ||
    runtime.status === 'running' ||
    runtime.status === 'awaiting-confirmation' ||
    runtime.status === 'awaiting-input'

  useEffect(() => {
    if (!selectedBranchId || branches.some((branch) => branch.id === selectedBranchId)) return
    setSelectedBranchId(null)
  }, [branches, selectedBranchId])

  const traveling = !!selectedTimeline && isSelectedActive && isTimeTraveling(selectedTimeline)
  const timelineInteractive = !!selectedTimeline && isSelectedActive && !locked

  const run = (action: () => Promise<void>): void => {
    action().catch((error: unknown) => {
      Log.tag('ChatBranchControl').warn('branch/time travel action failed', { error: String(error) })
    })
  }

  const space = currentSession.space ?? WorkspaceSpaceKind.System
  const canToggleRestoreFiles = space === WorkspaceSpaceKind.System
  const showRestoreFilesControl = space !== WorkspaceSpaceKind.Browser
  const setResolvedRestoreFiles = (value: boolean): void => {
    setRestoreFiles(
      resolveHistoryCheckpointTravelOptions(currentSession, { restoreFiles: value }).restoreFiles
    )
  }
  const options = resolveHistoryCheckpointTravelOptions(currentSession, { restoreFiles })

  const handleSelectBranchNode = (branchId: string): void => {
    setSelectedBranchId((current) => current === branchId ? null : branchId)
  }

  const openContextMenu = (branchId: string, event: MouseEvent<SVGGElement>): void => {
    setSelectedBranchId(null)
    setContextMenu({ branchId, x: event.clientX, y: event.clientY })
  }

  const contextBranch = contextMenu
    ? toNullable(branches.find((branch) => branch.id === contextMenu.branchId))
    : null

  const openCreatePrompt = (sourceBranchId: string): void => {
    setContextMenu(null)
    setNameDraft('')
    setNamePrompt({ kind: 'create', sourceBranchId })
  }

  const openRenamePrompt = (branch: ConversationBranch): void => {
    setContextMenu(null)
    const displayName = getBranchDisplayName(branch)
    setNameDraft(displayName)
    setNamePrompt({ kind: 'rename', branchId: branch.id, initialName: displayName })
  }

  const submitNamePrompt = (): void => {
    const normalized = nameDraft.replace(/\s+/g, ' ').trim()
    if (normalized.isBlank || !namePrompt) return
    if (namePrompt.kind === 'create') {
      run(() => createSessionBranch(normalized, namePrompt.sourceBranchId))
    } else {
      renameSessionBranch(namePrompt.branchId, normalized)
    }
    setNamePrompt(null)
    setNameDraft('')
  }

  const preventPopoverDismiss = (event: Event): void => {
    const target = event.target
    if (!(target instanceof Node)) return
    if (
      isOverlayTarget(target, contextMenuRef.current) ||
      namePromptRef.current?.contains(target) ||
      namePrompt
    ) {
      event.preventDefault()
    }
  }

  return {
    visible: historyCapabilities.showControl,
    currentSession,
    open,
    setOpen,
    restoreFiles,
    setRestoreFiles: setResolvedRestoreFiles,
    canToggleRestoreFiles,
    showRestoreFilesControl,
    selectedBranchId,
    contextMenu,
    setContextMenu,
    namePrompt,
    setNamePrompt,
    nameDraft,
    setNameDraft,
    contextMenuRef,
    namePromptRef,
    branches,
    showBranches,
    detailBranchId,
    showTimeline,
    selectedBranch,
    isSelectedActive,
    selectedTimeline,
    branchTree,
    treeLayout,
    locked,
    traveling,
    timelineInteractive,
    contextBranch,
    options,
    run,
    handleSelectBranchNode,
    openContextMenu,
    openCreatePrompt,
    openRenamePrompt,
    submitNamePrompt,
    preventPopoverDismiss,
    travelToHead,
    travelToCheckpoint,
    switchSessionBranch,
    deleteSessionBranch,
  }
}

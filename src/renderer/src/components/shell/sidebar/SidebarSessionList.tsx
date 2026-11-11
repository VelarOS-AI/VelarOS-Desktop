import {
  type DragEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { ArchiveIcon } from '@phosphor-icons/react/dist/csr/Archive'
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { DotsSixVerticalIcon } from '@phosphor-icons/react/dist/csr/DotsSixVertical'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { PushPinSimpleIcon } from '@phosphor-icons/react/dist/csr/PushPinSimple'
import { PushPinSimpleSlashIcon } from '@phosphor-icons/react/dist/csr/PushPinSimpleSlash'

import { MarqueeText } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { ScrollArea } from '@velaros-ai/ui/primitives/layout/ScrollArea'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'
import { isEmpty, optionalWhen, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { TimerLease } from '@velaros-ai/velaros/core/utils/TimerScope'

import { type WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { getWorkspaceSpaceDescriptor } from '@/components/business/workspace/workspaceSpaceDescriptors'
import { WorkspaceSpaceIcon } from '@/components/business/workspace/WorkspaceSpaceIcon'
import { type ChatSessionListItem } from '@/hooks/chat/runtime/hooks/useChat/index'
import { useSidebarSessionBackgroundTasks } from '@/hooks/shell/useSidebarSessionBackgroundTasks'
import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { useWorkspaceSpaces } from '@/hooks/workspace/useWorkspaceSpaces'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'

import { resolveSidebarFolderAddMenuPosition } from './sidebarFolderAddMenuPosition.pure'
import {
  readCollapsedSidebarFolderIds,
  saveCollapsedSidebarFolderIds,
} from './sidebarFolderCollapseStore'
import { SidebarSessionHeader } from './SidebarSessionHeader'
import {
  getSidebarSessionKeyboardItemId,
  resolveSidebarKeyboardNavigationToggleAction,
  shouldEnableSidebarKeyboardNavigationFromShortcut,
  SidebarKeyboardRootAttribute,
  SidebarSessionKeyboardItemAttribute,
  type SidebarSessionListControl,
} from './sidebarSessionList.shared'
import { SidebarSessionRow } from './SidebarSessionRow'
import { SidebarSessionSearchDialog } from './SidebarSessionSearchDialog'

import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarSessionListProps {
  control: SidebarSessionListControl
}

type FolderDropPlacement = 'before' | 'after'
type FolderMemberDropPlacement = 'before' | 'after' | 'inside'

const SidebarFolderDragDataType = 'application/x-velaros-sidebar-folder'
const SidebarMemberDragDataType = 'application/x-velaros-sidebar-member'

interface FolderDragState {
  draggingFolderId: string
  overFolderId: Nullable<string>
  placement: FolderDropPlacement
}

interface MemberDragState {
  draggingMemberSessionId: string
  overFolderId: Nullable<string>
  overMemberSessionId: Nullable<string>
  placement: FolderMemberDropPlacement
}

function isEditableKeyboardTarget(target: Nullable<EventTarget>): boolean {
  if (!(target instanceof HTMLElement)) return false

  return !!target.closest('input, textarea, [contenteditable="true"]')
}

function hasTransferType(event: DragEvent<HTMLElement>, type: string): boolean {
  return Array.from(event.dataTransfer.types).includes(type)
}

export function SidebarSessionList({ control }: SidebarSessionListProps): ReactElement {
  const spaces = useWorkspaceSpaces()
  const { locale, t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const timers = useTimerScope('SidebarSessionList')
  const {
    collapsed,
    sessions,
    folderGroups,
    activeSessionId,
    activeSessionVisible,
    isDeleteDisabled,
    deletingSessionId,
    state,
  } = control
  const { actions, onToggleSidebar } = control

  const sessionsLabelId = useId()
  const scrollHideTimerRef = useRef<Nullable<TimerLease>>(null)
  const [scrollBarVisible, setScrollBarVisible] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [newFolderOpen, setNewFolderOpen] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [collapsedFolderIds, setCollapsedFolderIds] = useState<ReadonlySet<string>>(() =>
    readCollapsedSidebarFolderIds()
  )
  const [addMenu, setAddMenu] =
    useState<Nullable<{ folderId: string; top: number; left: number }>>(null)
  const [pendingArchiveFolder, setPendingArchiveFolder] =
    useState<Nullable<{ folderId: string; title: string }>>(null)
  const [folderDragState, setFolderDragState] = useState<Nullable<FolderDragState>>(null)
  const folderDragStateRef = useRef<Nullable<FolderDragState>>(null)
  const [memberDragState, setMemberDragState] = useState<Nullable<MemberDragState>>(null)
  const memberDragStateRef = useRef<Nullable<MemberDragState>>(null)
  const [activeFolderTitleMarqueeId, setActiveFolderTitleMarqueeId] =
    useState<Nullable<string>>(null)
  const addMenuCloseTimerRef = useRef<Nullable<TimerLease>>(null)
  const [keyboardNavigationActive, setKeyboardNavigationActive] = useState(false)
  const sidebarWasCollapsedRef = useRef(collapsed)
  const keyboardNavigationWasActiveRef = useRef(false)

  const memberSessionIds = useMemo(
    () => sessions.map((session) => session.memberSessionId),
    [sessions]
  )
  const {
    runningSessionIds,
    error: backgroundTasksError,
    refresh: refreshRunningBackgroundTasks,
  } = useSidebarSessionBackgroundTasks(memberSessionIds, { enabled: !collapsed })

  useEffect(() => {
    if (isEmpty(folderGroups)) return

    const folderIds = new Set(folderGroups.map((group) => group.folderId))
    setCollapsedFolderIds((prev) => {
      const next = new Set([...prev].filter((folderId) => folderIds.has(folderId)))
      if (next.size === prev.size) return prev

      return saveCollapsedSidebarFolderIds(next)
    })
  }, [folderGroups])

  const toggleFolder = useCallback((folderId: string): void => {
    setCollapsedFolderIds((prev) => {
      const next = new Set(prev)
      if (next.has(folderId)) next.delete(folderId)
      else next.add(folderId)
      return saveCollapsedSidebarFolderIds(next)
    })
  }, [])

  const cancelAddMenuClose = useCallback((): void => {
    addMenuCloseTimerRef.current?.cancel()
    addMenuCloseTimerRef.current = null
  }, [])

  const openAddMenu = useCallback(
    (folderId: string, anchor: HTMLElement): void => {
      cancelAddMenuClose()
      const anchorRect = anchor.getBoundingClientRect()
      const position = resolveSidebarFolderAddMenuPosition({
        anchorRect,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      })
      setAddMenu({ folderId, ...position })
    },
    [cancelAddMenuClose]
  )

  const scheduleAddMenuClose = useCallback((): void => {
    cancelAddMenuClose()
    addMenuCloseTimerRef.current = timers.after(140, () => {
      setAddMenu(null)
      addMenuCloseTimerRef.current = null
    })
  }, [cancelAddMenuClose, timers])

  const addWorkspaceToFolder = useCallback(
    (folderId: string, space: WorkspaceSpaceKind): void => {
      cancelAddMenuClose()
      setAddMenu(null)
      actions.onAddWorkspaceToFolder(folderId, space)
    },
    [actions, cancelAddMenuClose]
  )

  /** 确认对话框已经关了：归档被拒（还有工作区在跑、别的会话在处理）或失败时弹出原因，不能悄无声息。 */
  const archiveFolder = useCallback(
    async (folderId: string): Promise<void> => {
      try {
        await actions.onArchiveFolder(folderId)
      } catch (error) {
        const appError = AppError.from(error)
        messageLatest.current.open({
          title: tLatest.current('sidebar.archiveFolderErrorTitle'),
          description:
            appError.message.trim() || tLatest.current('sidebar.archiveFolderErrorFallback'),
          tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
          showClose: true,
        })
      }
    },
    [actions, messageLatest, tLatest]
  )

  const resolveReorderedFolderIds = useCallback(
    (draggedFolderId: string, targetFolderId: string, placement: FolderDropPlacement): string[] => {
      const folderIds = folderGroups.map((group) => group.folderId)
      const draggedIndex = folderIds.indexOf(draggedFolderId)
      const targetIndex = folderIds.indexOf(targetFolderId)
      if (draggedIndex < 0 || targetIndex < 0 || draggedFolderId === targetFolderId)
        return folderIds

      const next = [...folderIds]
      const [dragged] = next.splice(draggedIndex, 1)
      const targetIndexAfterRemoval = next.indexOf(targetFolderId)
      const insertIndex = targetIndexAfterRemoval + (placement === 'after' ? 1 : 0)
      next.splice(insertIndex, 0, dragged!)
      return next
    },
    [folderGroups]
  )

  const beginFolderDrag = useCallback((event: DragEvent<HTMLElement>, folderId: string): void => {
    const targetElement = event.target instanceof HTMLElement ? event.target : null
    if (targetElement?.closest('[data-folder-drag-exempt="true"]')) {
      event.preventDefault()
      return
    }

    event.stopPropagation()
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(SidebarFolderDragDataType, folderId)
    event.dataTransfer.setData('text/plain', folderId)
    memberDragStateRef.current = null
    setMemberDragState(null)
    const nextState: FolderDragState = {
      draggingFolderId: folderId,
      overFolderId: null,
      placement: 'before',
    }
    folderDragStateRef.current = nextState
    setFolderDragState(nextState)
  }, [])

  const updateFolderDragTarget = useCallback(
    (event: DragEvent<HTMLElement>, folderId: string): void => {
      const draggingFolderId = folderDragStateRef.current?.draggingFolderId
      if (!draggingFolderId || draggingFolderId === folderId) return

      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      const rect = event.currentTarget.getBoundingClientRect()
      const placement: FolderDropPlacement =
        event.clientY > rect.top + rect.height / 2 ? 'after' : 'before'

      const prev = folderDragStateRef.current
      if (
        prev?.draggingFolderId === draggingFolderId &&
        prev.overFolderId === folderId &&
        prev.placement === placement
      )
        return

      const nextState: FolderDragState = { draggingFolderId, overFolderId: folderId, placement }
      folderDragStateRef.current = nextState
      setFolderDragState(nextState)
    },
    []
  )

  const finishFolderDrop = useCallback(
    (event: DragEvent<HTMLElement>, targetFolderId: string): void => {
      const draggingFolderId =
        folderDragStateRef.current?.draggingFolderId ||
        event.dataTransfer.getData(SidebarFolderDragDataType) ||
        event.dataTransfer.getData('text/plain')
      if (!draggingFolderId || draggingFolderId === targetFolderId) {
        folderDragStateRef.current = null
        setFolderDragState(null)
        return
      }

      event.preventDefault()
      const placement = folderDragStateRef.current?.placement ?? 'before'
      actions.onReorderFolders(
        resolveReorderedFolderIds(draggingFolderId, targetFolderId, placement)
      )
      folderDragStateRef.current = null
      setFolderDragState(null)
    },
    [actions, resolveReorderedFolderIds]
  )

  const endFolderDrag = useCallback((): void => {
    folderDragStateRef.current = null
    setFolderDragState(null)
  }, [])

  const isMemberDragEvent = useCallback(
    (event: DragEvent<HTMLElement>): boolean =>
      !!memberDragStateRef.current || hasTransferType(event, SidebarMemberDragDataType),
    []
  )

  const resetMemberDragState = useCallback((): void => {
    memberDragStateRef.current = null
    setMemberDragState(null)
  }, [])

  const beginMemberDrag = useCallback(
    (event: DragEvent<HTMLElement>, session: ChatSessionListItem): void => {
      const targetElement = event.target instanceof HTMLElement ? event.target : null
      if (targetElement?.closest('[data-session-drag-exempt="true"]')) {
        event.preventDefault()
        return
      }

      event.stopPropagation()
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData(SidebarMemberDragDataType, session.memberSessionId)
      event.dataTransfer.setData('text/plain', session.memberSessionId)
      folderDragStateRef.current = null
      setFolderDragState(null)
      const nextState: MemberDragState = {
        draggingMemberSessionId: session.memberSessionId,
        overFolderId: session.folderId,
        overMemberSessionId: null,
        placement: 'inside',
      }
      memberDragStateRef.current = nextState
      setMemberDragState(nextState)
    },
    []
  )

  const updateMemberDragTarget = useCallback(
    (event: DragEvent<HTMLElement>, session: ChatSessionListItem): void => {
      const draggingMemberSessionId = memberDragStateRef.current?.draggingMemberSessionId
      if (!draggingMemberSessionId) return

      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'move'
      if (draggingMemberSessionId === session.memberSessionId) return

      const rect = event.currentTarget.getBoundingClientRect()
      const placement: FolderDropPlacement =
        event.clientY > rect.top + rect.height / 2 ? 'after' : 'before'
      const prev = memberDragStateRef.current
      if (
        prev?.draggingMemberSessionId === draggingMemberSessionId &&
        prev.overFolderId === session.folderId &&
        prev.overMemberSessionId === session.memberSessionId &&
        prev.placement === placement
      )
        return

      const nextState: MemberDragState = {
        draggingMemberSessionId,
        overFolderId: session.folderId,
        overMemberSessionId: session.memberSessionId,
        placement,
      }
      memberDragStateRef.current = nextState
      setMemberDragState(nextState)
    },
    []
  )

  const updateMemberFolderDropTarget = useCallback(
    (event: DragEvent<HTMLElement>, targetFolderId: string): void => {
      const draggingMemberSessionId = memberDragStateRef.current?.draggingMemberSessionId
      if (!draggingMemberSessionId) return

      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'move'

      const prev = memberDragStateRef.current
      if (
        prev?.draggingMemberSessionId === draggingMemberSessionId &&
        prev.overFolderId === targetFolderId &&
        !prev.overMemberSessionId &&
        prev.placement === 'inside'
      )
        return

      const nextState: MemberDragState = {
        draggingMemberSessionId,
        overFolderId: targetFolderId,
        overMemberSessionId: null,
        placement: 'inside',
      }
      memberDragStateRef.current = nextState
      setMemberDragState(nextState)
    },
    []
  )

  const finishMemberDrop = useCallback(
    (
      event: DragEvent<HTMLElement>,
      targetFolderId: Nullable<string>,
      targetMemberSessionId?: LooseOptional<string>
    ): void => {
      const draggingMemberSessionId =
        memberDragStateRef.current?.draggingMemberSessionId ||
        event.dataTransfer.getData(SidebarMemberDragDataType)
      const normalizedTargetMemberSessionId = targetMemberSessionId?.trim()

      if (!draggingMemberSessionId) {
        resetMemberDragState()
        return
      }

      event.preventDefault()
      event.stopPropagation()

      if (draggingMemberSessionId === normalizedTargetMemberSessionId) {
        resetMemberDragState()
        return
      }
      const statePlacement = memberDragStateRef.current?.placement
      const placement =
        normalizedTargetMemberSessionId &&
        (statePlacement === 'before' || statePlacement === 'after')
          ? statePlacement
          : 'inside'

      actions.onMoveSession({
        memberSessionId: draggingMemberSessionId,
        targetFolderId,
        targetMemberSessionId: normalizedTargetMemberSessionId,
        placement,
      })
      resetMemberDragState()
    },
    [actions, resetMemberDragState]
  )

  const endMemberDrag = useCallback((): void => {
    resetMemberDragState()
  }, [resetMemberDragState])

  useEffect(() => cancelAddMenuClose, [cancelAddMenuClose])

  const sessionKeyboardItemIds = useMemo(() => {
    const ids = sessions
      .filter((session) => session.folderId === null)
      .map((session) => getSidebarSessionKeyboardItemId('session', session.itemId))
    for (const group of folderGroups) {
      ids.push(getSidebarSessionKeyboardItemId('folder', group.folderId))
      if (collapsedFolderIds.has(group.folderId)) continue
      for (const member of group.members) {
        ids.push(getSidebarSessionKeyboardItemId('session', member.itemId))
      }
    }
    return ids
  }, [collapsedFolderIds, folderGroups, sessions])

  const revealScrollBar = useCallback((): void => {
    setScrollBarVisible(true)
    scrollHideTimerRef.current?.cancel()
    scrollHideTimerRef.current = timers.after(900, () => {
      setScrollBarVisible(false)
      scrollHideTimerRef.current = null
    })
  }, [timers])

  useEffect(
    () => (): void => {
      scrollHideTimerRef.current?.cancel()
    },
    []
  )

  const getKeyboardRoot = useCallback(
    (): Nullable<HTMLElement> =>
      document.querySelector<HTMLElement>(`[${SidebarKeyboardRootAttribute}="true"]`),
    []
  )

  const getKeyboardItemElements = useCallback((): HTMLElement[] => {
    const root = getKeyboardRoot()
    if (!root) return []

    return Array.from(
      root.querySelectorAll<HTMLElement>(`[${SidebarSessionKeyboardItemAttribute}]`)
    ).filter((element) => {
      if (element instanceof HTMLButtonElement && element.disabled) return false
      if (element.hidden || element.closest('[hidden]')) return false
      if (getComputedStyle(element).pointerEvents === 'none') return false

      return true
    })
  }, [getKeyboardRoot])

  const focusKeyboardItem = useCallback(
    (itemId: string): boolean => {
      const target = getKeyboardItemElements().find(
        (element) => element.getAttribute(SidebarSessionKeyboardItemAttribute) === itemId
      )

      target?.focus({ preventScroll: false })
      return !!target
    },
    [getKeyboardItemElements]
  )

  const focusFirstKeyboardItem = useCallback((): void => {
    getKeyboardItemElements()[0]?.focus({ preventScroll: false })
  }, [getKeyboardItemElements])

  const resolveActiveKeyboardItemId = useCallback((): Nullable<string> => {
    const activeSession = sessions.find((session) => session.id === activeSessionId)
    if (activeSession) {
      const itemId = getSidebarSessionKeyboardItemId('session', activeSession.itemId)
      if (sessionKeyboardItemIds.includes(itemId)) return itemId
      if (activeSession.folderId) {
        const folderId = getSidebarSessionKeyboardItemId('folder', activeSession.folderId)
        if (sessionKeyboardItemIds.includes(folderId)) return folderId
      }
    }
    return toNullable(sessionKeyboardItemIds[0])
  }, [activeSessionId, sessions, sessionKeyboardItemIds])

  const focusActiveKeyboardItem = useCallback((): void => {
    const nextItemId = resolveActiveKeyboardItemId()
    if (nextItemId && focusKeyboardItem(nextItemId)) return

    focusFirstKeyboardItem()
  }, [focusFirstKeyboardItem, focusKeyboardItem, resolveActiveKeyboardItemId])

  const focusAdjacentKeyboardItem = useCallback(
    (currentItemId: Nullable<string>, direction: 1 | -1): void => {
      const keyboardItemElements = getKeyboardItemElements()
      if (isEmpty(keyboardItemElements)) return

      const currentIndex = currentItemId
        ? keyboardItemElements.findIndex(
            (element) => element.getAttribute(SidebarSessionKeyboardItemAttribute) === currentItemId
          )
        : -1
      const fallbackItemId = resolveActiveKeyboardItemId()
      const fallbackIndex = fallbackItemId
        ? keyboardItemElements.findIndex(
            (element) =>
              element.getAttribute(SidebarSessionKeyboardItemAttribute) === fallbackItemId
          )
        : -1
      const baseIndex =
        currentIndex >= 0
          ? currentIndex
          : fallbackIndex >= 0
            ? fallbackIndex
            : direction > 0
              ? -1
              : 0
      const nextIndex =
        (baseIndex + direction + keyboardItemElements.length) % keyboardItemElements.length

      keyboardItemElements[nextIndex]?.focus({ preventScroll: false })
    },
    [getKeyboardItemElements, resolveActiveKeyboardItemId]
  )

  useEffect(() => {
    const wasCollapsed = sidebarWasCollapsedRef.current

    if (collapsed !== wasCollapsed && keyboardNavigationActive) {
      const frame = timers.nextFrame(focusActiveKeyboardItem, {
        label: 'sidebar.keyboardNavigation.refocusAfterToggle',
      })
      sidebarWasCollapsedRef.current = collapsed
      return (): void => {
        frame.cancel()
      }
    }

    sidebarWasCollapsedRef.current = collapsed
  }, [collapsed, focusActiveKeyboardItem, keyboardNavigationActive, timers])

  useEffect(() => {
    if (!keyboardNavigationActive) {
      keyboardNavigationWasActiveRef.current = false
      return
    }

    if (keyboardNavigationWasActiveRef.current) return

    keyboardNavigationWasActiveRef.current = true
    const frame = timers.nextFrame(focusActiveKeyboardItem, {
      label: 'sidebar.keyboardNavigation.focusActive',
    })
    return (): void => {
      frame.cancel()
    }
  }, [focusActiveKeyboardItem, keyboardNavigationActive, timers])

  const toggleKeyboardNavigation = useCallback((): void => {
    setKeyboardNavigationActive((active) => !active)
  }, [])

  useEffect(() => {
    if (searchOpen || pendingArchiveFolder) return

    const handleWindowKeyboardNavigationShortcut = (event: globalThis.KeyboardEvent): void => {
      if (!document.hasFocus()) return
      const targetIsEditable = isEditableKeyboardTarget(event.target)

      const shouldEnable = shouldEnableSidebarKeyboardNavigationFromShortcut({
        key: event.key,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        repeat: event.repeat,
        targetIsEditable,
      })
      if (shouldEnable) {
        event.preventDefault()
        event.stopPropagation()
        setKeyboardNavigationActive(true)
        timers.nextFrame(focusActiveKeyboardItem, {
          label: 'sidebar.keyboardNavigation.focusShortcut',
        })
        return
      }

      if (!keyboardNavigationActive || !getKeyboardRoot()?.contains(document.activeElement)) return

      const toggleAction = resolveSidebarKeyboardNavigationToggleAction({
        key: event.key,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        repeat: event.repeat,
        targetIsEditable,
        keyboardNavigationArmed: keyboardNavigationActive,
        collapsed,
      })
      if (toggleAction) {
        event.preventDefault()
        event.stopPropagation()
        onToggleSidebar()
        return
      }

      if (targetIsEditable || event.repeat) return
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return

      const targetElement = event.target instanceof HTMLElement ? event.target : null
      const currentItemElement = toNullable(
        targetElement?.closest<HTMLElement>(`[${SidebarSessionKeyboardItemAttribute}]`)
      )

      event.preventDefault()
      event.stopPropagation()

      const currentItemId = currentItemElement?.getAttribute(SidebarSessionKeyboardItemAttribute)
      const direction = event.key === 'ArrowDown' ? 1 : -1

      focusAdjacentKeyboardItem(toNullable(currentItemId), direction)
    }

    window.addEventListener('keydown', handleWindowKeyboardNavigationShortcut)
    return (): void => {
      window.removeEventListener('keydown', handleWindowKeyboardNavigationShortcut)
    }
  }, [
    collapsed,
    focusActiveKeyboardItem,
    focusAdjacentKeyboardItem,
    getKeyboardRoot,
    keyboardNavigationActive,
    onToggleSidebar,
    pendingArchiveFolder,
    searchOpen,
    timers,
  ])

  const renderSessionRow = (session: ChatSessionListItem): ReactElement => {
    const dropPlacement =
      memberDragState?.overMemberSessionId === session.id &&
      (memberDragState.placement === 'before' || memberDragState.placement === 'after')
        ? memberDragState.placement
        : null
    return (
      <SidebarSessionRow
        key={session.itemId}
        control={{
          session,
          activeSessionId,
          activeSessionVisible,
          deletingSessionId,
          hasRunningBackgroundTasks: runningSessionIds.has(session.id),
          onRefreshRunningBackgroundTasks: () => {
            void refreshRunningBackgroundTasks()
          },
          state,
          actions,
          memberDrag: {
            draggingMemberSessionId: toNullable(memberDragState?.draggingMemberSessionId),
            dropPlacement,
            onBeginSessionDrag: beginMemberDrag,
            onUpdateSessionDragTarget: updateMemberDragTarget,
            onFinishSessionDrop: (event, target) =>
              finishMemberDrop(event, target.folderId, target.id),
            onEndSessionDrag: endMemberDrag,
          },
        }}
      />
    )
  }

  const renderFolderGroup = (group: (typeof folderGroups)[number]): ReactElement => {
    const folderCollapsed = collapsedFolderIds.has(group.folderId)
    const folderTitle = group.folderTitle.trim() || t('sidebar.newFolder')
    const folderHasActiveMember = group.members.some((member) => member.id === activeSessionId)

    return (
      <li
        key={group.folderId}
        className={styles.sessionFolderGroup}
        data-dragging={folderDragState?.draggingFolderId === group.folderId}
        data-drop-placement={optionalWhen(
          folderDragState?.overFolderId === group.folderId,
          folderDragState?.placement
        )}
        data-member-drop-placement={optionalWhen(
          memberDragState?.overFolderId === group.folderId && !memberDragState.overMemberSessionId,
          memberDragState?.placement
        )}
        onDragOver={(event) => {
          if (isMemberDragEvent(event)) {
            updateMemberFolderDropTarget(event, group.folderId)
            return
          }

          updateFolderDragTarget(event, group.folderId)
        }}
        onDrop={(event) => {
          if (isMemberDragEvent(event)) {
            finishMemberDrop(event, group.folderId)
            return
          }

          finishFolderDrop(event, group.folderId)
        }}
        onDragEnd={() => {
          endFolderDrag()
          endMemberDrag()
        }}
      >
        <div
          className={styles.sessionFolderHeader}
          data-pinned={group.isPinned}
          data-active={folderHasActiveMember}
          draggable
          title={t('sidebar.reorderFolder')}
          onDragStart={(event) => beginFolderDrag(event, group.folderId)}
          onMouseEnter={() => setActiveFolderTitleMarqueeId(group.folderId)}
          onMouseLeave={() => setActiveFolderTitleMarqueeId(null)}
        >
          <Button
            {...{
              [SidebarSessionKeyboardItemAttribute]: getSidebarSessionKeyboardItemId(
                'folder',
                group.folderId
              ),
            }}
            variant="ghost"
            size="sm"
            className={styles.sessionFolderMain}
            aria-expanded={!folderCollapsed}
            data-active={folderHasActiveMember}
            onClick={() => toggleFolder(group.folderId)}
          >
            <span className={styles.sessionFolderLeadIconSlot} aria-hidden="true">
              {folderCollapsed ? (
                <CaretRightIcon className={styles.sessionFolderChevronIcon} />
              ) : (
                <CaretDownIcon className={styles.sessionFolderChevronIcon} />
              )}
              <DotsSixVerticalIcon className={styles.sessionFolderDragIcon} />
            </span>
            <FolderSimpleIcon className={styles.sessionFolderGlyphIcon} />
            <span className={styles.sessionFolderTitle}>
              <MarqueeText
                title={folderTitle}
                active={activeFolderTitleMarqueeId === group.folderId}
              >
                {folderTitle}
              </MarqueeText>
            </span>
          </Button>

          <div
            className={styles.sessionFolderControls}
            data-folder-drag-exempt="true"
            draggable={false}
          >
            <IconButton
              label={group.isPinned ? t('sidebar.unpinFolder') : t('sidebar.pinFolder')}
              size="icon-sm"
              variant="ghost"
              className={`${styles.sessionAction} ${styles.sessionFolderPinButton}`}
              data-pinned={group.isPinned}
              draggable={false}
              onClick={(event) => {
                event.stopPropagation()
                actions.onSetFolderPinned(group.folderId, !group.isPinned)
              }}
            >
              {group.isPinned ? (
                <PushPinSimpleSlashIcon className={styles.sessionActionIcon} />
              ) : (
                <PushPinSimpleIcon className={styles.sessionActionIcon} />
              )}
            </IconButton>

            <IconButton
              label={t('sidebar.archiveFolder')}
              size="icon-sm"
              variant="ghost"
              className={`${styles.sessionAction} ${styles.sessionFolderArchiveButton}`}
              disabled={isDeleteDisabled || deletingSessionId === group.folderId}
              draggable={false}
              onClick={(event) => {
                event.stopPropagation()
                setPendingArchiveFolder({ folderId: group.folderId, title: folderTitle })
              }}
            >
              <ArchiveIcon className={styles.sessionActionIcon} />
            </IconButton>
          </div>

          <span className={styles.sessionFolderCount}>{group.members.length}</span>

          <div
            className={styles.folderAddControl}
            data-tour-id="sidebar-folder-add"
            data-folder-drag-exempt="true"
            draggable={false}
            onMouseEnter={(event) => openAddMenu(group.folderId, event.currentTarget)}
            onMouseLeave={scheduleAddMenuClose}
          >
            <span
              className={styles.folderAddButton}
              aria-label={t('sidebar.addWorkspaceToFolder')}
              title={t('sidebar.addWorkspaceToFolder')}
            >
              <PlusIcon className={styles.sessionActionIcon} />
            </span>
          </div>
        </div>

        {!folderCollapsed && !isEmpty(group.members) && (
          <ul className={styles.sessionFolderList}>{group.members.map(renderSessionRow)}</ul>
        )}
      </li>
    )
  }

  return (
    <>
      {!collapsed && (
        <SidebarSessionHeader
          keyboardNavigationActive={keyboardNavigationActive}
          sessionsLabelId={sessionsLabelId}
          onStartNewFolder={() => {
            setFolderName('')
            setNewFolderOpen(true)
          }}
          onStartNewChat={actions.onStartNewChat}
          onOpenSearch={() => setSearchOpen(true)}
          onToggleKeyboardNavigation={toggleKeyboardNavigation}
        />
      )}

      <SidebarSessionSearchDialog
        open={searchOpen}
        sessions={sessions}
        members={sessions}
        activeSessionId={activeSessionId}
        onOpenChange={setSearchOpen}
        onNavigateChat={actions.onNavigateChat}
        onSelectSession={actions.onSelectSession}
      />

      <ScrollArea
        className={`${styles.body} ${scrollBarVisible ? styles.bodyScrollActive : ''}`}
        onScroll={revealScrollBar}
      >
        {!collapsed && (
          <>
            {backgroundTasksError && (
              <div role="alert">
                <p>{translateAppErrorMessage(locale, backgroundTasksError)}</p>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void refreshRunningBackgroundTasks()}
                >
                  {t('common.refresh')}
                </Button>
              </div>
            )}
            <Stack asChild gap="xs">
              <ul
                className={`${styles.sessionList} ${
                  keyboardNavigationActive ? styles.sessionListKeyboardActive : ''
                }`}
                data-tour-id="sidebar-workspace-list"
                aria-labelledby={sessionsLabelId}
                onDragOver={(event) => {
                  if (isMemberDragEvent(event)) event.preventDefault()
                }}
                onDrop={(event) => {
                  if (isMemberDragEvent(event)) finishMemberDrop(event, null)
                }}
              >
                {sessions.filter((session) => session.folderId === null).map(renderSessionRow)}
                {folderGroups.map((group) => renderFolderGroup(group))}
              </ul>
            </Stack>
          </>
        )}
      </ScrollArea>

      {addMenu
        ? createPortal(
            <div
              className={styles.folderAddPopover}
              data-tour-id="sidebar-folder-add-menu"
              style={{ top: addMenu.top, left: addMenu.left }}
              role="menu"
              onMouseEnter={cancelAddMenuClose}
              onMouseLeave={scheduleAddMenuClose}
            >
              {/* 取值域 = 注册表的空间全集，不在这里另写一份空间清单。 */}
              {spaces.map(({ id: space }) => {
                const descriptor = getWorkspaceSpaceDescriptor(space)
                return (
                  <button
                    key={space}
                    type="button"
                    className={styles.folderAddItem}
                    title={t(descriptor.hintKey)}
                    onClick={() => addWorkspaceToFolder(addMenu.folderId, space)}
                  >
                    <WorkspaceSpaceIcon space={space} size={15} />
                    <span className={styles.folderAddItemTip}>{t(descriptor.labelKey)}</span>
                  </button>
                )
              })}
            </div>,
            document.body
          )
        : null}

      <Dialog open={newFolderOpen} onOpenChange={setNewFolderOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('sidebar.newFolder')}</DialogTitle>
          </DialogHeader>
          <Input
            value={folderName}
            onChange={(event) => setFolderName(event.currentTarget.value)}
            aria-label={t('sidebar.folderName')}
            autoFocus
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewFolderOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              disabled={!folderName.trim()}
              onClick={() => {
                actions.onStartNewFolder(folderName.trim())
                setNewFolderOpen(false)
              }}
            >
              {t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!pendingArchiveFolder}
        onOpenChange={(open) => {
          if (!open) setPendingArchiveFolder(null)
        }}
      >
        <DialogContent className="velar-confirm-dialog">
          <DialogHeader>
            <DialogTitle>
              {t('sidebar.archiveFolderDialogTitle', { title: pendingArchiveFolder?.title ?? '' })}
            </DialogTitle>
            <DialogDescription>{t('sidebar.archiveFolderDialogDescription')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPendingArchiveFolder(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              data-tour-id="sidebar-folder-archive-confirm"
              onClick={() => {
                const folderId = pendingArchiveFolder?.folderId
                setPendingArchiveFolder(null)
                if (folderId) void archiveFolder(folderId)
              }}
            >
              {t('sidebar.archiveConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

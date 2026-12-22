import {
  type DragEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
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

import { type ChatSessionListItem } from '@/hooks/chat/runtime/hooks/useChat/index'
import { useSidebarSessionBackgroundTasks } from '@/hooks/shell/useSidebarSessionBackgroundTasks'
import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'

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

function getDropPlacement(
  event: DragEvent<HTMLElement>,
  element: Element = event.currentTarget
): FolderDropPlacement {
  const rect = element.getBoundingClientRect()
  return event.clientY > rect.top + rect.height / 2 ? 'after' : 'before'
}

export function SidebarSessionList({ control }: SidebarSessionListProps): ReactElement {
  const { locale, t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const timers = useTimerScope('SidebarSessionList')
  const {
    collapsed,
    sessions,
    folderGroups,
    activeSessionId,
    activeSessionVisible,
    pendingOperationIds,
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
  const [pendingArchiveFolder, setPendingArchiveFolder] =
    useState<Nullable<{ folderId: string; title: string }>>(null)
  const [pendingDeleteSession, setPendingDeleteSession] =
    useState<Nullable<{ sessionId: string; title: string }>>(null)
  const [folderDragState, setFolderDragState] = useState<Nullable<FolderDragState>>(null)
  const folderDragStateRef = useRef<Nullable<FolderDragState>>(null)
  const [memberDragState, setMemberDragState] = useState<Nullable<MemberDragState>>(null)
  const memberDragStateRef = useRef<Nullable<MemberDragState>>(null)
  const [activeFolderTitleMarqueeId, setActiveFolderTitleMarqueeId] =
    useState<Nullable<string>>(null)
  const [keyboardNavigationActive, setKeyboardNavigationActive] = useState(false)
  const sidebarWasCollapsedRef = useRef(collapsed)
  const keyboardNavigationWasActiveRef = useRef(false)

  const sidebarEntries = useMemo(
    () =>
      [
        ...sessions
          .filter((session) => session.folderId === null)
          .map((session) => ({
            kind: 'session' as const,
            session,
            pinned: session.isMemberPinned,
          })),
        ...folderGroups.map((group) => ({
          kind: 'folder' as const,
          group,
          pinned: group.isPinned,
        })),
      ].sort((left, right) => Number(right.pinned) - Number(left.pinned)),
    [folderGroups, sessions]
  )

  const memberSessionIds = useMemo(() => sessions.map((session) => session.id), [sessions])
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

  /** 删除确认后执行；运行中、恢复中或磁盘删除失败时提示原因。 */
  const deleteSession = useCallback(
    async (sessionId: string): Promise<void> => {
      try {
        await actions.onDeleteSession(sessionId)
      } catch (error) {
        const appError = AppError.from(error)
        messageLatest.current.open({
          title: tLatest.current('archive.deleteErrorTitle'),
          description: translateAppErrorMessage(locale, error),
          tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
          showClose: true,
        })
      }
    },
    [actions, locale, messageLatest, tLatest]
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
      if (!draggingFolderId || !hasTransferType(event, SidebarFolderDragDataType)) return

      const source = folderGroups.find((group) => group.folderId === draggingFolderId)
      const target = folderGroups.find((group) => group.folderId === folderId)
      if (draggingFolderId === folderId || source?.isPinned !== target?.isPinned) {
        if (folderDragStateRef.current?.overFolderId) {
          const state: FolderDragState = {
            draggingFolderId,
            overFolderId: null,
            placement: 'before',
          }
          folderDragStateRef.current = state
          setFolderDragState(state)
        }
        return
      }

      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      const placement = getDropPlacement(
        event,
        event.currentTarget.firstElementChild ?? event.currentTarget
      )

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
    [folderGroups]
  )

  const finishFolderDrop = useCallback(
    (event: DragEvent<HTMLElement>, targetFolderId: string): void => {
      const draggingFolderId = folderDragStateRef.current?.draggingFolderId
      if (!draggingFolderId || !hasTransferType(event, SidebarFolderDragDataType)) return
      const source = folderGroups.find((group) => group.folderId === draggingFolderId)
      const target = folderGroups.find((group) => group.folderId === targetFolderId)
      if (
        !source ||
        !target ||
        draggingFolderId === targetFolderId ||
        source.isPinned !== target.isPinned
      ) {
        folderDragStateRef.current = null
        setFolderDragState(null)
        return
      }

      event.preventDefault()
      const placement = getDropPlacement(
        event,
        event.currentTarget.firstElementChild ?? event.currentTarget
      )
      actions.onReorderFolders(
        resolveReorderedFolderIds(draggingFolderId, targetFolderId, placement)
      )
      folderDragStateRef.current = null
      setFolderDragState(null)
    },
    [actions, folderGroups, resolveReorderedFolderIds]
  )

  const endFolderDrag = useCallback((): void => {
    folderDragStateRef.current = null
    setFolderDragState(null)
  }, [])

  const isMemberDragEvent = useCallback(
    (event: DragEvent<HTMLElement>): boolean =>
      !!memberDragStateRef.current && hasTransferType(event, SidebarMemberDragDataType),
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
      event.dataTransfer.setData(SidebarMemberDragDataType, session.id)
      folderDragStateRef.current = null
      setFolderDragState(null)
      const nextState: MemberDragState = {
        draggingMemberSessionId: session.id,
        overFolderId: null,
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
      if (!draggingMemberSessionId || !isMemberDragEvent(event)) return

      event.stopPropagation()
      const canReorder =
        draggingMemberSessionId !== session.id && !pendingOperationIds.has(session.id)
      event.preventDefault()
      event.dataTransfer.dropEffect = canReorder ? 'move' : 'none'
      const placement = canReorder ? getDropPlacement(event) : 'inside'
      const overFolderId = canReorder ? session.folderId : null
      const overMemberSessionId = canReorder ? session.id : null
      const prev = memberDragStateRef.current
      if (
        prev?.draggingMemberSessionId === draggingMemberSessionId &&
        prev.overFolderId === overFolderId &&
        prev.overMemberSessionId === overMemberSessionId &&
        prev.placement === placement
      )
        return

      const nextState: MemberDragState = {
        draggingMemberSessionId,
        overFolderId,
        overMemberSessionId,
        placement,
      }
      memberDragStateRef.current = nextState
      setMemberDragState(nextState)
    },
    [isMemberDragEvent, pendingOperationIds]
  )

  const updateMemberFolderDropTarget = useCallback(
    (event: DragEvent<HTMLElement>, targetFolderId: string): void => {
      const draggingMemberSessionId = memberDragStateRef.current?.draggingMemberSessionId
      if (!draggingMemberSessionId) return

      event.stopPropagation()
      if (pendingOperationIds.has(targetFolderId)) return
      event.preventDefault()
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
    [pendingOperationIds]
  )

  const finishMemberDrop = useCallback(
    (
      event: DragEvent<HTMLElement>,
      targetFolderId: Nullable<string>,
      targetMemberSessionId?: LooseOptional<string>
    ): void => {
      const draggingMemberSessionId = memberDragStateRef.current?.draggingMemberSessionId
      if (!draggingMemberSessionId || !isMemberDragEvent(event)) return

      event.preventDefault()
      event.stopPropagation()

      if (
        draggingMemberSessionId === targetMemberSessionId ||
        pendingOperationIds.has(draggingMemberSessionId) ||
        (!!targetFolderId && pendingOperationIds.has(targetFolderId)) ||
        (!!targetMemberSessionId && pendingOperationIds.has(targetMemberSessionId))
      ) {
        resetMemberDragState()
        return
      }
      actions.onMoveSession({
        memberSessionId: draggingMemberSessionId,
        targetFolderId,
        targetMemberSessionId,
        placement: targetMemberSessionId ? getDropPlacement(event) : 'inside',
      })
      if (targetFolderId && collapsedFolderIds.has(targetFolderId)) toggleFolder(targetFolderId)
      resetMemberDragState()
    },
    [
      actions,
      collapsedFolderIds,
      isMemberDragEvent,
      pendingOperationIds,
      resetMemberDragState,
      toggleFolder,
    ]
  )

  const endMemberDrag = useCallback((): void => {
    resetMemberDragState()
  }, [resetMemberDragState])

  const sessionKeyboardItemIds = useMemo(() => {
    const ids: string[] = []
    for (const entry of sidebarEntries) {
      if (entry.kind === 'session') {
        ids.push(getSidebarSessionKeyboardItemId('session', entry.session.id))
        continue
      }
      const { group } = entry
      ids.push(getSidebarSessionKeyboardItemId('folder', group.folderId))
      if (collapsedFolderIds.has(group.folderId)) continue
      for (const member of group.members) {
        ids.push(getSidebarSessionKeyboardItemId('session', member.id))
      }
    }
    return ids
  }, [collapsedFolderIds, sidebarEntries])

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
      const itemId = getSidebarSessionKeyboardItemId('session', activeSession.id)
      if (sessionKeyboardItemIds.includes(itemId)) return itemId
      if (activeSession.folderId) {
        const folderId = getSidebarSessionKeyboardItemId('folder', activeSession.folderId)
        if (sessionKeyboardItemIds.includes(folderId)) return folderId
      }
    }
    return toNullable(sessionKeyboardItemIds[0])
  }, [activeSessionId, sessions, sessionKeyboardItemIds])

  // 切换会话或展开侧栏时定位当前行。消息更新不应把正在浏览历史的用户拉回原处。
  const currentItemId =
    activeSessionVisible && !collapsed && activeSessionId ? resolveActiveKeyboardItemId() : null
  useLayoutEffect(() => {
    if (!currentItemId) return
    getKeyboardRoot()?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [currentItemId, getKeyboardRoot])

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
    if (searchOpen || pendingArchiveFolder || pendingDeleteSession) return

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
    pendingDeleteSession,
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
        key={getSidebarSessionKeyboardItemId('session', session.id)}
        control={{
          session,
          activeSessionId,
          activeSessionVisible,
          pendingOperationIds,
          hasRunningBackgroundTasks: runningSessionIds.has(session.id),
          onRefreshRunningBackgroundTasks: () => {
            void refreshRunningBackgroundTasks()
          },
          onRequestDelete: (sessionId, title) => setPendingDeleteSession({ sessionId, title }),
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
    const folderTitle = group.title.trim() || t('sidebar.newFolder')
    const folderHasActiveMember =
      activeSessionVisible && group.members.some((member) => member.id === activeSessionId)

    return (
      <li
        key={getSidebarSessionKeyboardItemId('folder', group.folderId)}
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
            aria-current={folderCollapsed && folderHasActiveMember ? 'true' : undefined}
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
              disabled={pendingOperationIds.has(group.folderId)}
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
              disabled={pendingOperationIds.has(group.folderId)}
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
          >
            <IconButton
              className={styles.folderAddButton}
              label={t('sidebar.newChat')}
              variant="ghost"
              size="icon-sm"
              onClick={() => actions.onStartNewChat(group.folderId)}
            >
              <PlusIcon className={styles.sessionActionIcon} />
            </IconButton>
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
                  if (!isMemberDragEvent(event)) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  const prev = memberDragStateRef.current
                  if (prev && (prev.overFolderId || prev.overMemberSessionId)) {
                    const next: MemberDragState = {
                      ...prev,
                      overFolderId: null,
                      overMemberSessionId: null,
                      placement: 'inside',
                    }
                    memberDragStateRef.current = next
                    setMemberDragState(next)
                  }
                }}
                onDrop={(event) => {
                  if (isMemberDragEvent(event)) finishMemberDrop(event, null)
                }}
              >
                {sidebarEntries.map((entry) =>
                  entry.kind === 'session'
                    ? renderSessionRow(entry.session)
                    : renderFolderGroup(entry.group)
                )}
              </ul>
            </Stack>
          </>
        )}
      </ScrollArea>

      <Dialog open={newFolderOpen} onOpenChange={setNewFolderOpen}>
        <DialogContent className={styles.newFolderDialog} aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{t('sidebar.newFolder')}</DialogTitle>
          </DialogHeader>
          <Input
            value={folderName}
            onChange={(event) => setFolderName(event.currentTarget.value)}
            aria-label={t('sidebar.folderName')}
            placeholder={t('sidebar.folderName')}
            autoFocus
          />
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setNewFolderOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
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

      <Dialog
        open={!!pendingDeleteSession}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteSession(null)
        }}
      >
        <DialogContent className="velar-confirm-dialog">
          <DialogHeader>
            <DialogTitle>
              {t('sidebar.deleteSessionDialogTitle', { title: pendingDeleteSession?.title ?? '' })}
            </DialogTitle>
            <DialogDescription>{t('archive.deleteDialogDescription')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPendingDeleteSession(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                const sessionId = pendingDeleteSession?.sessionId
                setPendingDeleteSession(null)
                if (sessionId) void deleteSession(sessionId)
              }}
            >
              {t('archive.deleteConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

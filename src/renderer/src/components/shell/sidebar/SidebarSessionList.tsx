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
import { DesktopModSidebarSessionListBeforeSlots } from '@mods/rendererCatalog'
import { AgentEngineBrandIcon } from '@agent-engines/renderer/brand/AgentEngineBrandIcon'
import { useAvailableAgentEnginePluginContributions } from '@agent-engines/renderer/hooks/useAvailableAgentEnginePluginContributions'
import { SidebarRemoteSessions } from '@plugins/chatgpt/renderer/components/SidebarRemoteSessions'
import {
  ArchiveIcon,
  CaretDownIcon,
  CaretRightIcon,
  DotsSixVerticalIcon,
  FolderSimpleIcon,
  PlusIcon,
  PushPinSimpleIcon,
  PushPinSimpleSlashIcon,
} from '@phosphor-icons/react'
import { isEmpty, optionalWhen, toNullable } from '@velaros-ai/core'
import type { TimerLease } from '@velaros-ai/core/utils/TimerScope'
import { MarqueeText } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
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

import { type WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { getWorkspaceSpaceDescriptor } from '@components/business/workspace/workspaceSpaceDescriptors'
import { WorkspaceSpaceIcon } from '@components/business/workspace/WorkspaceSpaceIcon'
import type { ChatSessionListItem } from '@hooks/chat'
import { useTimerScope } from '@hooks/generic'
import { useSidebarSessionBackgroundTasks } from '@hooks/shell/useSidebarSessionBackgroundTasks'
import { useEnterableWorkspaceSpaces } from '@hooks/workspace/useSpaceRuntimeGates'
import {
  dispatchOnboardingSidebarDemoFolderArchived,
  OnboardingCloseSidebarSessionSearchEventName,
  readOnboardingSidebarDemoFolderId,
} from '@utils/onboarding/onboardingInteractionEvents'
import { useI18n } from '@/i18n'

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
  const { t } = useI18n()
  // folder「+」弹层的取值域：与启动页同一份（注册表 + 运行门），门控空间开了门才出现。
  const enterableSpaces = useEnterableWorkspaceSpaces()
  const engineContributions = useAvailableAgentEnginePluginContributions()
  const timers = useTimerScope('SidebarSessionList')
  const {
    collapsed,
    sessions,
    folderGroups,
    newSessionKind,
    activeSessionId,
    activeMemberSessionId,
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
  const addMenuPinnedByTourRef = useRef(false)
  const archiveDialogOpenedByTourRef = useRef(false)
  const [keyboardNavigationActive, setKeyboardNavigationActive] = useState(false)
  const sidebarWasCollapsedRef = useRef(collapsed)
  const keyboardNavigationWasActiveRef = useRef(false)

  const memberSessionIds = useMemo(
    () => folderGroups.flatMap((group) => group.members.map((member) => member.memberSessionId)),
    [folderGroups]
  )
  const uniqueSessionIds = useMemo(() => [...new Set(memberSessionIds)], [memberSessionIds])
  const { runningSessionIds, refresh: refreshRunningBackgroundTasks } =
    useSidebarSessionBackgroundTasks(uniqueSessionIds, { enabled: !collapsed })

  useEffect(() => {
    const closeSearch = (): void => setSearchOpen(false)
    window.addEventListener(OnboardingCloseSidebarSessionSearchEventName, closeSearch)
    return () =>
      window.removeEventListener(OnboardingCloseSidebarSessionSearchEventName, closeSearch)
  }, [])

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
    if (document.documentElement.dataset.tourStep === 'workspace-pick') return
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
        overFolderId: session.id,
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
      if (!draggingMemberSessionId || draggingMemberSessionId === session.memberSessionId) return

      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'move'

      const rect = event.currentTarget.getBoundingClientRect()
      const placement: FolderDropPlacement =
        event.clientY > rect.top + rect.height / 2 ? 'after' : 'before'
      const prev = memberDragStateRef.current
      if (
        prev?.draggingMemberSessionId === draggingMemberSessionId &&
        prev.overFolderId === session.id &&
        prev.overMemberSessionId === session.memberSessionId &&
        prev.placement === placement
      )
        return

      const nextState: MemberDragState = {
        draggingMemberSessionId,
        overFolderId: session.id,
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
      targetFolderId: string,
      targetMemberSessionId?: LooseOptional<string>
    ): void => {
      const draggingMemberSessionId =
        memberDragStateRef.current?.draggingMemberSessionId ||
        event.dataTransfer.getData(SidebarMemberDragDataType)
      const normalizedTargetMemberSessionId = targetMemberSessionId?.trim()

      if (
        !draggingMemberSessionId ||
        (normalizedTargetMemberSessionId &&
          draggingMemberSessionId === normalizedTargetMemberSessionId)
      ) {
        resetMemberDragState()
        return
      }

      event.preventDefault()
      event.stopPropagation()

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

  // 引导从文件夹「+」切到三选一菜单后，菜单就是当前锚点。
  // 此时 scrim 会接管原「+」所在位置的命中，必须锁住菜单，不能再由 mouseleave 关闭。
  useEffect(() => {
    const syncTourMenuPin = (): void => {
      const pinned = document.documentElement.dataset.tourStep === 'workspace-pick'
      if (pinned) cancelAddMenuClose()
      else if (addMenuPinnedByTourRef.current) setAddMenu(null)
      addMenuPinnedByTourRef.current = pinned
    }

    syncTourMenuPin()
    const observer = new MutationObserver(syncTourMenuPin)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-tour-step'],
    })
    return () => observer.disconnect()
  }, [cancelAddMenuClose])

  useEffect(() => {
    const observer = new MutationObserver(() => {
      if (!archiveDialogOpenedByTourRef.current) return
      if (document.documentElement.dataset.tourStep === 'sidebar-folder-archive-confirm') return

      archiveDialogOpenedByTourRef.current = false
      setPendingArchiveFolder(null)
    })
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-tour-step'],
    })
    return () => observer.disconnect()
  }, [])

  const sessionKeyboardItemIds = useMemo(() => {
    const ids: string[] = []
    for (const group of folderGroups) {
      ids.push(getSidebarSessionKeyboardItemId('folder', group.folderId))
      if (collapsedFolderIds.has(group.folderId)) continue
      for (const member of group.members) {
        ids.push(getSidebarSessionKeyboardItemId('session', member.itemId))
      }
    }
    return ids
  }, [collapsedFolderIds, folderGroups])
  const visualKeyboardNavigationActive = keyboardNavigationActive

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
    const activeMemberItemId = folderGroups
      .find((group) => group.folderId === activeSessionId)
      ?.members.find((member) => member.memberSessionId === activeMemberSessionId)?.itemId
    if (activeMemberItemId) {
      const id = getSidebarSessionKeyboardItemId('session', activeMemberItemId)
      if (sessionKeyboardItemIds.includes(id)) return id
    }
    if (activeSessionId) {
      const folderId = getSidebarSessionKeyboardItemId('folder', activeSessionId)
      if (sessionKeyboardItemIds.includes(folderId)) return folderId
    }
    return toNullable(sessionKeyboardItemIds[0])
  }, [activeSessionId, activeMemberSessionId, folderGroups, sessionKeyboardItemIds])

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
    if (searchOpen) return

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

      if (!keyboardNavigationActive) return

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
    keyboardNavigationActive,
    onToggleSidebar,
    searchOpen,
    timers,
  ])

  const renderFolderGroup = (group: (typeof folderGroups)[number]): ReactElement => {
    const folderCollapsed = collapsedFolderIds.has(group.folderId)
    const folderTitle =
      group.folderTitle.trim() || group.title.trim() || t('sidebar.newConversationTitle')
    const folderHasActiveMember = group.folderId === activeSessionId
    const isOnboardingDemoFolder = readOnboardingSidebarDemoFolderId() === group.folderId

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
          data-onboarding-demo-folder={isOnboardingDemoFolder ? 'true' : undefined}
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
              data-tour-id={isOnboardingDemoFolder ? 'sidebar-folder-archive' : undefined}
              size="icon-sm"
              variant="ghost"
              className={`${styles.sessionAction} ${styles.sessionFolderArchiveButton}`}
              disabled={isDeleteDisabled || deletingSessionId === group.folderId}
              draggable={false}
              onClick={(event) => {
                event.stopPropagation()
                archiveDialogOpenedByTourRef.current =
                  isOnboardingDemoFolder &&
                  document.documentElement.dataset.tourStep === 'sidebar-folder-archive'
                setPendingArchiveFolder({ folderId: group.folderId, title: folderTitle })
              }}
            >
              <ArchiveIcon className={styles.sessionActionIcon} />
            </IconButton>
          </div>

          <span className={styles.sessionFolderCount}>{group.members.length}</span>

          <div
            className={styles.folderAddControl}
            data-tour-id={isOnboardingDemoFolder ? 'sidebar-demo-folder-add' : 'sidebar-folder-add'}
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
          <ul className={styles.sessionFolderList}>
            {group.members.map((member) => {
              const dropPlacement =
                memberDragState?.overMemberSessionId === member.memberSessionId &&
                (memberDragState.placement === 'before' || memberDragState.placement === 'after')
                  ? memberDragState.placement
                  : null

              return (
                <SidebarSessionRow
                  key={member.itemId}
                  control={{
                    session: member,
                    activeSessionId,
                    activeMemberSessionId,
                    activeSessionVisible,
                    deletingSessionId,
                    hasRunningBackgroundTasks: runningSessionIds.has(member.memberSessionId),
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
                      onFinishSessionDrop: (event, targetSession) =>
                        finishMemberDrop(event, targetSession.id, targetSession.memberSessionId),
                      onEndSessionDrag: endMemberDrag,
                    },
                  }}
                />
              )
            })}
          </ul>
        )}
      </li>
    )
  }

  return (
    <>
      {!collapsed && (
        <SidebarSessionHeader
          keyboardNavigationActive={keyboardNavigationActive}
          keyboardNavigationVisualActive={visualKeyboardNavigationActive}
          sessionsLabelId={sessionsLabelId}
          onStartNewFolder={actions.onStartNewFolder}
          onOpenSearch={() => setSearchOpen(true)}
          onToggleKeyboardNavigation={toggleKeyboardNavigation}
        />
      )}

      <SidebarSessionSearchDialog
        open={searchOpen}
        sessions={sessions}
        sessionKind={newSessionKind}
        activeSessionId={activeSessionId}
        activeMemberSessionId={activeMemberSessionId}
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
            <DesktopModSidebarSessionListBeforeSlots onNavigateChat={actions.onNavigateChat} />
            <SidebarRemoteSessions onNavigateChat={actions.onNavigateChat} />
            <Stack asChild gap="xs">
              <ul
                className={`${styles.sessionList} ${
                  visualKeyboardNavigationActive ? styles.sessionListKeyboardActive : ''
                }`}
                data-tour-id="sidebar-workspace-list"
                aria-labelledby={sessionsLabelId}
              >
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
              {/* 取值域 = 注册表按「暴露档 + 运行门」筛出的可新建集合：外部 agent 等
                  门控空间**开了门就出现**，不再写死三档（那份写死的清单认不出后注册的空间）。 */}
              {enterableSpaces.map((space) => {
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
              {engineContributions.map((engine) => (
                <button
                  key={engine.pluginId}
                  type="button"
                  className={styles.folderAddItem}
                  title={engine.displayName}
                  onClick={() => {
                    actions.onAddEngineWorkspaceToFolder(addMenu.folderId, engine.engineId)
                    setAddMenu(null)
                  }}
                >
                  <AgentEngineBrandIcon engineId={engine.engineId} size={15} />
                  <span className={styles.folderAddItemTip}>{engine.displayName}</span>
                </button>
              ))}
            </div>,
            document.body
          )
        : null}

      <Dialog
        open={!!pendingArchiveFolder}
        onOpenChange={(open) => {
          if (!open) {
            archiveDialogOpenedByTourRef.current = false
            setPendingArchiveFolder(null)
          }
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
                archiveDialogOpenedByTourRef.current = false
                setPendingArchiveFolder(null)
                if (folderId)
                  void actions.onArchiveFolder(folderId).then(() => {
                    dispatchOnboardingSidebarDemoFolderArchived(folderId)
                  })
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

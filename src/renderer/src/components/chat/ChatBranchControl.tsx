import {
  type CSSProperties,
  type MouseEvent,
  type ReactElement,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowsLeftRightIcon,
  CheckIcon,
  PencilSimpleIcon,
  PlusIcon,
  QuestionMarkIcon,
  TrashIcon,
  TreeStructureIcon,
} from '@phosphor-icons/react'

import { Button } from '@velaros/ui-foundation/buttons/Button'
import { IconButton } from '@velaros/ui-foundation/buttons/IconButton'
import { Text } from '@velaros/ui-foundation/display/Text'
import { Input } from '@velaros/ui-foundation/forms/Input'
import { Switch } from '@velaros/ui-foundation/forms/Switch'
import { AnchoredPopover } from '@velaros/ui-foundation/overlays/AnchoredPopover'
import { BubbleTooltip } from '@velaros/ui-foundation/overlays/Tooltip'

import { useChat } from '@hooks/chat'
import type { ConversationBranch } from '@hooks/chat/runtime/models/chatTypes'
import {
  activeCheckpointIndex,
  isTimeTraveling,
} from '@hooks/chat/state/session/conversationCheckpoints.pure'
import {
  getBranchDisplayName,
  isMainBranch,
} from '@hooks/chat/state/session/sessionBranches.pure'
import {
  branchHasChildren,
  buildSessionBranchTree,
  canCreateBranchFrom,
  resolveBranchCheckpoints,
  SessionBranchMaxDepth,
  SessionBranchMaxRetained,
  type SessionBranchTreeNode,
} from '@hooks/chat/state/session/sessionBranchTree.pure'
import { StyleUtils } from '@utils/style/style.utils'
import { buildStructureTreeLayout } from '@/components/tree/structureTreeLayout.pure'
import { StructureTreeView } from '@/components/tree/StructureTreeView'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/ChatBranchControl.module.css'

const cx = StyleUtils.bindCx(styles)
const BranchPanelWidth = 160
const BranchPanelStyle: CSSProperties = {
  width: BranchPanelWidth,
  minWidth: BranchPanelWidth,
  maxWidth: `min(${BranchPanelWidth}px, calc(100vw - 24px))`,
}

function formatTimelineTime(timestamp: number): string {
  const date = new Date(timestamp)
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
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

type NamePromptState =
  | { kind: 'create'; sourceBranchId: string }
  | { kind: 'rename'; branchId: string; initialName: string }

interface BranchContextMenuState {
  branchId: string
  x: number
  y: number
}

interface ChatBranchControlProps {
  variant?: 'composer' | 'topbar'
}

function isOverlayTarget(target: EventTarget | null, menuRef: Nullable<HTMLDivElement>): boolean {
  if (!(target instanceof Node)) {
    return false
  }
  return !!menuRef?.contains(target)
}

export function shouldShowBranchControl(session: {
  checkpoints: { checkpoints: readonly unknown[] }
  branches: readonly unknown[]
  workspaceSourceRoot: unknown
}): boolean {
  const branchingSupported = isPresent(session.workspaceSourceRoot)
  const showBranches = branchingSupported && session.branches.length >= 1
  return !session.checkpoints.checkpoints.isEmpty || (showBranches && session.branches.length > 1)
}

export function ChatBranchControl({
  variant = 'composer',
}: ChatBranchControlProps = {}): Nullable<ReactElement> {
  const { t } = useI18n()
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

  const [open, setOpen] = useState(false)
  const [restoreFiles, setRestoreFiles] = useState(false)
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
    if (!open) {
      setSelectedBranchId(null)
      setContextMenu(null)
      setNamePrompt(null)
    }
  }, [open])

  useEffect(() => {
    if (!contextMenu) {
      return
    }
    const dismissPointer = (event: Event): void => {
      if (!(event instanceof PointerEvent) || event.button !== 0) {
        return
      }
      if (isOverlayTarget(event.target, contextMenuRef.current)) {
        return
      }
      if (namePromptRef.current?.contains(event.target as Node)) {
        return
      }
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
  const branchingSupported = isPresent(currentSession.workspaceSourceRoot)
  const showBranches = branchingSupported && branches.length >= 1
  const detailBranchId = showBranches ? selectedBranchId : currentSession.activeBranchId
  const showTimeline = isPresent(detailBranchId)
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

  const orderedCheckpoints = useMemo(
    () => (selectedTimeline ? [...selectedTimeline.checkpoints].reverse() : []),
    [selectedTimeline]
  )

  useEffect(() => {
    if (!selectedBranchId || branches.some((branch) => branch.id === selectedBranchId)) {
      return
    }
    setSelectedBranchId(null)
  }, [branches, selectedBranchId])

  if (!shouldShowBranchControl(currentSession)) {
    return null
  }

  const traveling = !!selectedTimeline && isSelectedActive && isTimeTraveling(selectedTimeline)
  const timelineInteractive = !!selectedTimeline && isSelectedActive && !locked
  const anchorLabel = isTimeTraveling(currentSession.checkpoints)
    ? `${t('chat.branchControlTitle')} · ${t('chat.checkpointTraveling', {
        position: String(activeCheckpointIndex(currentSession.checkpoints) + 1),
        total: String(currentSession.checkpoints.checkpoints.length),
      })}`
    : t('chat.branchControlTitle')

  const run = (action: () => Promise<void>): void => {
    action().catch((error: unknown) => {
      Log.tag('ChatBranchControl').warn('branch/time travel action failed', { error: String(error) })
    })
  }

  const options = { restoreFiles }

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
    if (normalized.isBlank || !namePrompt) {
      return
    }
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
    if (!(target instanceof Node)) {
      return
    }
    if (
      isOverlayTarget(target, contextMenuRef.current) ||
      namePromptRef.current?.contains(target) ||
      namePrompt
    ) {
      event.preventDefault()
    }
  }

  const renderContextMenu = (): Nullable<ReactElement> => {
    if (!contextMenu || !contextBranch) {
      return null
    }
    const branch = contextBranch
    const isActive = branch.id === currentSession.activeBranchId
    const forkLimit = canCreateBranchFrom(currentSession, branch.id)
    const canDelete =
      !locked && !isMainBranch(branch) && !isActive && !branchHasChildren(currentSession.branches, branch.id)

    return (
      <div
        ref={contextMenuRef}
        className={styles.contextMenu}
        style={{ left: contextMenu.x, top: contextMenu.y }}
        onPointerDown={(event) => event.stopPropagation()}
        role="toolbar"
        aria-label={t('chat.branchControlTitle')}
      >
        <button
          type="button"
          className={styles.menuIcon}
          disabled={locked || isActive}
          aria-label={t('chat.branchSwitch')}
          title={t('chat.branchSwitch')}
          onClick={() => {
            setContextMenu(null)
            run(() => switchSessionBranch(branch.id, options))
          }}
        >
          <ArrowsLeftRightIcon size={14} weight="bold" />
        </button>
        <button
          type="button"
          className={styles.menuIcon}
          disabled={locked || !forkLimit.allowed}
          aria-label={t('chat.branchCreateChild')}
          title={
            forkLimit.allowed
              ? t('chat.branchCreateChild')
              : forkLimit.reason === 'max-depth'
                ? t('chat.branchMaxDepth', { max: String(SessionBranchMaxDepth) })
                : forkLimit.reason === 'max-count'
                  ? t('chat.branchMaxCount', { max: String(SessionBranchMaxRetained) })
                  : t('chat.branchNotFound')
          }
          onClick={() => openCreatePrompt(branch.id)}
        >
          <PlusIcon size={14} weight="bold" />
        </button>
        <button
          type="button"
          className={styles.menuIcon}
          disabled={locked}
          aria-label={t('chat.branchRename')}
          title={t('chat.branchRename')}
          onClick={() => openRenamePrompt(branch)}
        >
          <PencilSimpleIcon size={14} weight="bold" />
        </button>
        <button
          type="button"
          className={cx('menuIcon', 'menuIconDanger')}
          disabled={!canDelete}
          aria-label={t('chat.branchDelete')}
          title={
            canDelete
              ? t('chat.branchDelete')
              : isActive
                ? t('chat.branchDeleteActive')
                : t('chat.branchDeleteHasChildren')
          }
          onClick={() => {
            setContextMenu(null)
            run(() => deleteSessionBranch(branch.id))
          }}
        >
          <TrashIcon size={14} weight="bold" />
        </button>
      </div>
    )
  }

  return (
    <>
      <AnchoredPopover
        open={open}
        onOpenChange={setOpen}
        className={styles.panel}
        side={variant === 'topbar' ? 'bottom' : 'top'}
        align="start"
        sideOffset={variant === 'topbar' ? 6 : 8}
        style={BranchPanelStyle}
        widthStrategy="content"
        onInteractOutside={preventPopoverDismiss}
        anchor={({ getAnchorProps }) => (
          <IconButton
            {...getAnchorProps<HTMLButtonElement>()}
            label={anchorLabel}
            size={variant === 'topbar' ? 'icon-sm' : 'icon'}
            className={cx(
              'anchor',
              variant === 'topbar' && 'anchorTopBar',
              isTimeTraveling(currentSession.checkpoints) && 'anchorTraveling'
            )}
          >
            <TreeStructureIcon size={16} weight="bold" className={styles.anchorIcon} />
          </IconButton>
        )}
      >
        <div className={styles.panelShell}>
          <div className={styles.panelHeader}>
            <div className={styles.panelTitleRow}>
              <Text className={styles.panelTitle}>{t('chat.branchControlTitle')}</Text>
              <BubbleTooltip
                content={t('chat.branchControlHelpCombined')}
                ariaLabel={t('chat.branchControlHelpAria')}
                side="top"
                align="start"
                sideOffset={6}
              >
                <span className={styles.helpButton} tabIndex={0}>
                  <QuestionMarkIcon size={11} weight="bold" />
                </span>
              </BubbleTooltip>
            </div>
            {traveling ? <span className={styles.travelingBadge}>{t('chat.checkpointTravelingShort')}</span> : null}
          </div>

          <div className={styles.panelBody}>
            {showBranches ? (
              <div className={styles.canvasColumn}>
                <StructureTreeView
                  className={styles.structureTree}
                  layout={treeLayout}
                  activeNodeId={currentSession.activeBranchId}
                  selectedNodeId={selectedBranchId ?? ''}
                  ariaLabel={t('chat.branchControlSessionBranchTitle')}
                  getNodeLabel={(nodeId) => {
                    const branch = branches.find((item) => item.id === nodeId)
                    return branch ? getBranchDisplayName(branch) : nodeId
                  }}
                  onSelectNode={handleSelectBranchNode}
                  onContextMenuNode={openContextMenu}
                  zoomInLabel={t('browser.zoomIn')}
                  zoomOutLabel={t('browser.zoomOut')}
                  resetZoomLabel={t('browser.resetZoom')}
                />
              </div>
            ) : null}
          </div>

          <div className={styles.panelFooter}>
            <div className={styles.restoreRow}>
              <Text className={styles.restoreLabel}>{t('chat.checkpointRestoreFilesShort')}</Text>
              <BubbleTooltip
                content={t('chat.branchControlHelpRestore')}
                ariaLabel={t('chat.branchControlHelpRestore')}
                side="top"
                align="center"
                sideOffset={6}
              >
                <span className={styles.helpButton} tabIndex={0}>
                  <QuestionMarkIcon size={10} weight="bold" />
                </span>
              </BubbleTooltip>
            </div>
            <Switch
              size="xs"
              tone="default"
              checked={restoreFiles}
              disabled={locked}
              aria-label={t('chat.checkpointRestoreFiles')}
              onCheckedChange={setRestoreFiles}
            />
          </div>

          {showTimeline && selectedTimeline ? (
            <div className={styles.timelineFlyout}>
              <div className={styles.timelineHeader}>
                <Text className={styles.timelineBranchName} truncate>
                  {selectedBranch ? getBranchDisplayName(selectedBranch) : t('chat.branchMenu')}
                </Text>
                {!isSelectedActive ? (
                  <button
                    type="button"
                    className={styles.iconChip}
                    disabled={locked}
                    aria-label={t('chat.branchControlSwitchBranch')}
                    title={t('chat.branchControlSwitchBranch')}
                    onClick={() => {
                      if (!detailBranchId) {
                        return
                      }
                      run(() => switchSessionBranch(detailBranchId, options))
                    }}
                  >
                    <ArrowsLeftRightIcon size={12} weight="bold" />
                  </button>
                ) : null}
              </div>

              <div className={styles.timelineScroll}>
                {orderedCheckpoints.isEmpty ? (
                  <Text className={styles.timelineEmpty}>{t('chat.branchControlEmpty')}</Text>
                ) : (
                  <ul className={styles.timeline}>
                    <li className={styles.timelineItem}>
                      <span className={cx('railDot', 'railDotHead', isSelectedActive && !traveling && 'railDotActive')} />
                      <button
                        type="button"
                        className={cx('timelineRow', isSelectedActive && !traveling && 'timelineRowActive')}
                        disabled={!timelineInteractive || !traveling}
                        onClick={() => run(() => travelToHead(options))}
                      >
                        <span className={styles.timelineLabel}>{t('chat.branchControlHeadLabel')}</span>
                        {isSelectedActive && !traveling ? <CheckIcon size={10} weight="bold" /> : null}
                      </button>
                    </li>
                    {orderedCheckpoints.map((checkpoint) => {
                      const isActive =
                        isSelectedActive && checkpoint.id === selectedTimeline.activeCheckpointId
                      return (
                        <li key={checkpoint.id} className={styles.timelineItem}>
                          <span className={cx('railDot', isActive && 'railDotActive')} />
                          <button
                            type="button"
                            className={cx('timelineRow', isActive && 'timelineRowActive')}
                            disabled={!timelineInteractive}
                            onClick={() => run(() => travelToCheckpoint(checkpoint.id, options))}
                          >
                            <span className={styles.timelineLabel} title={checkpoint.label}>
                              {checkpoint.label}
                            </span>
                            <span className={styles.timelineMeta}>{formatTimelineTime(checkpoint.createdAt)}</span>
                            {isActive ? <CheckIcon size={10} weight="bold" /> : null}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </div>
          ) : null}

          {namePrompt ? (
            <div
              ref={namePromptRef}
              className={styles.namePromptOverlay}
              onPointerDown={(event) => {
                event.stopPropagation()
                if (event.target === event.currentTarget) {
                  setNamePrompt(null)
                }
              }}
            >
              <div className={styles.namePromptCard}>
                <Text className={styles.namePromptTitle}>
                  {namePrompt.kind === 'rename'
                    ? t('chat.branchNamePromptRename')
                    : t('chat.branchNamePromptCreate')}
                </Text>
                <Input
                  autoFocus
                  size="sm"
                  value={nameDraft}
                  placeholder={t('chat.branchNamePromptPlaceholder')}
                  onChange={(event) => setNameDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      submitNamePrompt()
                    } else if (event.key === 'Escape') {
                      event.preventDefault()
                      setNamePrompt(null)
                    }
                  }}
                />
                <div className={styles.namePromptActions}>
                  <Button variant="ghost" size="sm" onClick={() => setNamePrompt(null)}>
                    {t('common.cancel')}
                  </Button>
                  <Button
                    variant="default"
                    size="sm"
                    disabled={nameDraft.replace(/\s+/g, ' ').trim().isBlank}
                    onClick={submitNamePrompt}
                  >
                    {namePrompt.kind === 'rename' ? t('chat.branchRename') : t('chat.branchCreate')}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </AnchoredPopover>

      {contextMenu && contextBranch ? createPortal(renderContextMenu(), document.body) : null}
    </>
  )
}

import { type MouseEvent, type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  CaretLeftIcon,
  CaretRightIcon,
  CheckIcon,
  GitBranchIcon,
  GitForkIcon,
  PencilSimpleIcon,
  QuestionMarkIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { AnchoredPopover, BubbleTooltip, Button, IconButton, Input, Switch, Text } from '@velaros/ui-foundation'

import { useChat } from '@hooks/chat'
import type { ConversationBranch } from '@hooks/chat/runtime/models/chatTypes'
import {
  activeCheckpointIndex,
  canStepBack,
  canStepForward,
  isTimeTraveling,
} from '@hooks/chat/state/session/conversationCheckpoints.pure'
import { isMainBranch } from '@hooks/chat/state/session/sessionBranches.pure'
import {
  SessionBranchMaxDepth,
  SessionBranchMaxRetained,
  buildSessionBranchTree,
  branchHasChildren,
  canCreateBranchFrom,
  resolveBranchCheckpoints,
  type SessionBranchTreeNode,
} from '@hooks/chat/state/session/sessionBranchTree.pure'
import { StructureTreeView } from '@/components/tree/StructureTreeView'
import { buildStructureTreeLayout } from '@/components/tree/structureTreeLayout.pure'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/ChatBranchControl.module.css'

const cx = StyleUtils.bindCx(styles)

function formatTimelineTime(timestamp: number): string {
  const date = new Date(timestamp)
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

function toLayoutInput(node: SessionBranchTreeNode): {
  id: string
  data: SessionBranchTreeNode
  children: ReturnType<typeof toLayoutInput>[]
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

function isOverlayTarget(target: EventTarget | null, menuRef: Nullable<HTMLDivElement>): boolean {
  if (!(target instanceof Node)) {
    return false
  }
  return !!menuRef?.contains(target)
}

export function ChatBranchControl(): Nullable<ReactElement> {
  const { t } = useI18n()
  const {
    currentSession,
    isStreaming,
    runtime,
    travelStepBack,
    travelStepForward,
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
  const [restoreFiles, setRestoreFiles] = useState(true)
  const [selectedBranchId, setSelectedBranchId] = useState(currentSession.activeBranchId)
  const [contextMenu, setContextMenu] = useState<Nullable<BranchContextMenuState>>(null)
  const [namePrompt, setNamePrompt] = useState<Nullable<NamePromptState>>(null)
  const [nameDraft, setNameDraft] = useState('')
  const contextMenuRef = useRef<HTMLDivElement>(null)
  const namePromptRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setSelectedBranchId(currentSession.activeBranchId)
  }, [currentSession.id, currentSession.activeBranchId])

  useEffect(() => {
    if (!open) {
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
  const selectedBranch = useMemo(
    () => toNullable(branches.find((branch) => branch.id === selectedBranchId)),
    [branches, selectedBranchId]
  )
  const isSelectedActive = selectedBranchId === currentSession.activeBranchId
  const selectedTimeline = useMemo(
    () => resolveBranchCheckpoints(currentSession, selectedBranchId),
    [currentSession, selectedBranchId]
  )
  const branchTree = useMemo(() => buildSessionBranchTree(branches), [branches])
  const treeLayout = useMemo(
    () =>
      buildStructureTreeLayout(branchTree.map(toLayoutInput), {
        horizontalSpacing: 30,
        verticalSpacing: 36,
        padding: 14,
      }),
    [branchTree]
  )

  const locked =
    isStreaming ||
    runtime.status === 'running' ||
    runtime.status === 'awaiting-confirmation' ||
    runtime.status === 'awaiting-input'

  const orderedCheckpoints = useMemo(
    () => [...selectedTimeline.checkpoints].reverse(),
    [selectedTimeline.checkpoints]
  )

  const showBranches = branchingSupported && branches.length >= 1
  if (currentSession.checkpoints.checkpoints.isEmpty && !(showBranches && branches.length > 1)) {
    return null
  }

  const traveling = isSelectedActive && isTimeTraveling(selectedTimeline)
  const canBack = isSelectedActive && canStepBack(selectedTimeline) && !locked
  const canForward = isSelectedActive && canStepForward(selectedTimeline) && !locked
  const timelineInteractive = isSelectedActive && !locked
  const badgeCount = currentSession.checkpoints.checkpoints.length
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

  const openContextMenu = (branchId: string, event: MouseEvent<SVGGElement>): void => {
    setSelectedBranchId(branchId)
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
    setNameDraft(branch.name)
    setNamePrompt({ kind: 'rename', branchId: branch.id, initialName: branch.name })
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
    const isMain = isMainBranch(branch)
    const forkLimit = canCreateBranchFrom(currentSession, branch.id)
    const canDelete =
      !locked && !isMain && !isActive && !branchHasChildren(currentSession.branches, branch.id)

    return (
      <div
        ref={contextMenuRef}
        className={styles.contextMenu}
        style={{ left: contextMenu.x, top: contextMenu.y }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        {!isActive ? (
          <button
            type="button"
            className={styles.menuItem}
            disabled={locked}
            onClick={() => {
              setContextMenu(null)
              run(() => switchSessionBranch(branch.id))
            }}
          >
            <GitBranchIcon size={13} />
            <span>{t('chat.branchSwitch')}</span>
          </button>
        ) : null}
        <button
          type="button"
          className={styles.menuItem}
          disabled={locked || !forkLimit.allowed}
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
          <GitForkIcon size={13} />
          <span>{t('chat.branchCreateChild')}</span>
        </button>
        <button
          type="button"
          className={styles.menuItem}
          disabled={locked}
          onClick={() => openRenamePrompt(branch)}
        >
          <PencilSimpleIcon size={13} />
          <span>{t('chat.branchRename')}</span>
        </button>
        {canDelete ? (
          <button
            type="button"
            className={cx('menuItem', 'menuItemDanger')}
            onClick={() => {
              setContextMenu(null)
              run(() => deleteSessionBranch(branch.id))
            }}
          >
            <TrashIcon size={13} />
            <span>{t('chat.branchDelete')}</span>
          </button>
        ) : null}
      </div>
    )
  }

  return (
    <>
      <AnchoredPopover
        open={open}
        onOpenChange={setOpen}
        className={styles.panel}
        side="top"
        align="start"
        sideOffset={8}
        widthStrategy="content"
        onInteractOutside={preventPopoverDismiss}
        anchor={({ getAnchorProps }) => (
          <IconButton
            {...getAnchorProps<HTMLButtonElement>()}
            label={anchorLabel}
            size="icon"
            className={cx('anchor', isTimeTraveling(currentSession.checkpoints) && 'anchorTraveling')}
          >
            <GitBranchIcon size={16} weight="bold" />
            {badgeCount > 0 ? <span className={styles.badge}>{badgeCount}</span> : null}
          </IconButton>
        )}
      >
        <div className={styles.panelShell}>
          <div className={styles.panelHeader}>
            <Text className={styles.panelTitle}>{t('chat.branchControlTitle')}</Text>
            <BubbleTooltip
              content={t('chat.branchControlHelpCombined')}
              ariaLabel={t('chat.branchControlHelpAria')}
              side="top"
              align="end"
              sideOffset={6}
            >
              <span className={styles.helpButton} tabIndex={0}>
                <QuestionMarkIcon size={11} weight="bold" />
              </span>
            </BubbleTooltip>
            {traveling ? <span className={styles.travelingBadge}>{t('chat.checkpointTravelingShort')}</span> : null}
          </div>

          <div className={styles.panelBody}>
            {showBranches ? (
              <div className={styles.canvasColumn}>
                <StructureTreeView
                  className={styles.structureTree}
                  layout={treeLayout}
                  activeNodeId={currentSession.activeBranchId}
                  selectedNodeId={selectedBranchId}
                  ariaLabel={t('chat.branchControlSessionBranchTitle')}
                  getNodeLabel={(nodeId) => branches.find((branch) => branch.id === nodeId)?.name ?? nodeId}
                  onSelectNode={setSelectedBranchId}
                  onContextMenuNode={openContextMenu}
                  panHint={t('chat.branchControlCanvasPanHint')}
                />
              </div>
            ) : null}

            <div className={styles.timelineColumn}>
              <div className={styles.timelineHeader}>
                <Text className={styles.timelineBranchName} truncate>
                  {selectedBranch?.name ?? t('chat.branchMenu')}
                </Text>
                <div className={styles.timelineActions}>
                  {!isSelectedActive ? (
                    <button
                      type="button"
                      className={styles.actionChip}
                      disabled={locked}
                      title={t('chat.branchControlSwitchBranch')}
                      onClick={() => run(() => switchSessionBranch(selectedBranchId))}
                    >
                      {t('chat.branchControlSwitchBranch')}
                    </button>
                  ) : null}
                  {isSelectedActive && !selectedTimeline.checkpoints.isEmpty ? (
                    <>
                      <button
                        type="button"
                        className={styles.iconChip}
                        disabled={!canBack}
                        aria-label={t('chat.checkpointBack')}
                        onClick={() => run(() => travelStepBack(options))}
                      >
                        <CaretLeftIcon size={12} weight="bold" />
                      </button>
                      <button
                        type="button"
                        className={styles.iconChip}
                        disabled={!canForward}
                        aria-label={t('chat.checkpointForward')}
                        onClick={() => run(() => travelStepForward(options))}
                      >
                        <CaretRightIcon size={12} weight="bold" />
                      </button>
                      {traveling ? (
                        <button
                          type="button"
                          className={styles.actionChip}
                          disabled={locked}
                          onClick={() => run(() => travelToHead(options))}
                        >
                          {t('chat.checkpointReturnToLatest')}
                        </button>
                      ) : null}
                    </>
                  ) : null}
                </div>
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
              size="sm"
              tone="neutral"
              checked={restoreFiles}
              disabled={locked}
              aria-label={t('chat.checkpointRestoreFiles')}
              onCheckedChange={setRestoreFiles}
            />
          </div>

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

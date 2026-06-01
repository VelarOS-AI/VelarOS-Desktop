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

import {
  AnchoredPopover,
  BubbleTooltip,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  Switch,
  Text,
} from '@velaros/ui-foundation'

import { useChat } from '@hooks/chat'
import type { ChatSession, ConversationBranch } from '@hooks/chat/runtime/models/chatTypes'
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
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function InlineHelpIcon({
  title,
  body,
  ariaLabel,
}: {
  title: string
  body: string
  ariaLabel: string
}): ReactElement {
  return (
    <BubbleTooltip
      content={
        <div className={styles.helpTooltip}>
          <div className={styles.helpTooltipSection}>
            <Text className={styles.helpTooltipTitle}>{title}</Text>
            <Text>{body}</Text>
          </div>
        </div>
      }
      ariaLabel={ariaLabel}
      side="top"
      align="center"
      sideOffset={8}
      contentClassName={styles.helpTooltipBubble}
    >
      <span
        className={styles.helpButton}
        tabIndex={0}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <QuestionMarkIcon size={11} weight="bold" />
      </span>
    </BubbleTooltip>
  )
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

/**
 * 输入框操作栏里的会话级分支 / 时间旅行控件。
 * 左侧为数据结构风格树（仅节点与连线）；名称悬浮显示，操作通过右键菜单。
 */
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

  useEffect(() => {
    setSelectedBranchId(currentSession.activeBranchId)
  }, [currentSession.id, currentSession.activeBranchId])

  useEffect(() => {
    if (!open) {
      setContextMenu(null)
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
      if (event.target instanceof Node && contextMenuRef.current?.contains(event.target)) {
        return
      }
      setContextMenu(null)
    }
    const dismissScroll = (): void => {
      setContextMenu(null)
    }
    window.addEventListener('pointerdown', dismissPointer)
    window.addEventListener('scroll', dismissScroll, true)
    return () => {
      window.removeEventListener('pointerdown', dismissPointer)
      window.removeEventListener('scroll', dismissScroll, true)
    }
  }, [contextMenu])

  const branches = currentSession.branches
  const branchingSupported = isPresent(currentSession.workspaceSourceRoot)
  const activeBranch = useMemo(
    () => toNullable(branches.find((branch) => branch.id === currentSession.activeBranchId)),
    [branches, currentSession.activeBranchId]
  )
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
    () => buildStructureTreeLayout(branchTree.map(toLayoutInput), { horizontalSpacing: 36, verticalSpacing: 44 }),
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
  const activeIndex = isSelectedActive ? activeCheckpointIndex(selectedTimeline) : 0
  const positionLabel = traveling
    ? t('chat.checkpointTraveling', {
        position: String(activeIndex + 1),
        total: String(selectedTimeline.checkpoints.length),
      })
    : t('chat.checkpointHistory', { total: String(selectedTimeline.checkpoints.length) })

  const run = (action: () => Promise<void>): void => {
    action().catch((error: unknown) => {
      Log.tag('ChatBranchControl').warn('branch/time travel action failed', { error: String(error) })
    })
  }

  const options = { restoreFiles }
  const badgeCount = currentSession.checkpoints.checkpoints.length
  const anchorLabel = isTimeTraveling(currentSession.checkpoints)
    ? `${t('chat.branchControlTitle')} · ${positionLabel}`
    : t('chat.branchControlTitle')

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
        onMouseDown={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        {!isActive ? (
          <Button
            variant="ghost"
            size="block"
            disabled={locked}
            onClick={() => {
              setContextMenu(null)
              run(() => switchSessionBranch(branch.id))
            }}
          >
            <GitBranchIcon size={14} />
            <Text truncate>{t('chat.branchSwitch')}</Text>
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="block"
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
          <GitForkIcon size={14} />
          <Text truncate>{t('chat.branchCreateChild')}</Text>
        </Button>
        <Button variant="ghost" size="block" disabled={locked} onClick={() => openRenamePrompt(branch)}>
          <PencilSimpleIcon size={14} />
          <Text truncate>{t('chat.branchRename')}</Text>
        </Button>
        {canDelete ? (
          <Button
            variant="ghost"
            size="block"
            onClick={() => {
              setContextMenu(null)
              run(() => deleteSessionBranch(branch.id))
            }}
          >
            <TrashIcon size={14} />
            <Text truncate>{t('chat.branchDelete')}</Text>
          </Button>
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
        onInteractOutside={(event) => {
          if (!contextMenu) {
            return
          }
          if (
            event.target instanceof Node &&
            contextMenuRef.current?.contains(event.target)
          ) {
            event.preventDefault()
          }
        }}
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
        <div className={styles.panelHeader}>
          <GitBranchIcon size={15} weight="bold" className={styles.panelHeaderIcon} />
          <div className={styles.panelHeaderMain}>
            <Text className={styles.panelTitle}>{t('chat.branchControlTitle')}</Text>
            <Text className={styles.panelSubtitle}>
              {activeBranch?.name ?? t('chat.branchMenu')}
              {selectedBranch && selectedBranch.id !== activeBranch?.id ? ` · ${selectedBranch.name}` : ''}
            </Text>
          </div>
          <div className={styles.panelHeaderActions}>
            {isTimeTraveling(currentSession.checkpoints) ? (
              <span className={styles.travelingBadge}>
                {t('chat.checkpointTraveling', {
                  position: String(activeCheckpointIndex(currentSession.checkpoints) + 1),
                  total: String(currentSession.checkpoints.checkpoints.length),
                })}
              </span>
            ) : null}
          </div>
        </div>

        <div className={styles.panelBody}>
          <div className={styles.panelMain}>
            {showBranches ? (
              <div className={styles.section}>
                <div className={styles.sectionHeaderRow}>
                  <Text className={styles.sectionLabel}>{t('chat.branchControlSessionBranchTitle')}</Text>
                  <InlineHelpIcon
                    title={t('chat.branchControlSessionBranchTitle')}
                    body={t('chat.branchControlHelpVsGit')}
                    ariaLabel={t('chat.branchControlHelpVsGit')}
                  />
                </div>
                <StructureTreeView
                  className={styles.structureTree}
                  layout={treeLayout}
                  activeNodeId={currentSession.activeBranchId}
                  selectedNodeId={selectedBranchId}
                  ariaLabel={t('chat.branchControlSessionBranchTitle')}
                  getNodeLabel={(nodeId) => branches.find((branch) => branch.id === nodeId)?.name ?? nodeId}
                  onSelectNode={setSelectedBranchId}
                  onContextMenuNode={openContextMenu}
                />
              </div>
            ) : null}

            <div className={styles.restoreRow}>
              <div className={styles.restoreLabelGroup}>
                <Text className={styles.restoreLabel}>{t('chat.checkpointRestoreFilesShort')}</Text>
                <InlineHelpIcon
                  title={t('chat.checkpointRestoreFilesShort')}
                  body={t('chat.branchControlHelpRestore')}
                  ariaLabel={t('chat.branchControlHelpRestore')}
                />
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
          </div>

          <div className={styles.timelinePanel}>
            <div className={styles.timelinePanelHeader}>
              <div className={styles.timelinePanelHeaderMain}>
                <div className={styles.sectionHeaderRow}>
                  <Text className={styles.timelinePanelTitle}>
                    {t('chat.branchControlTimelineTitle')}
                    {selectedBranch ? ` · ${selectedBranch.name}` : ''}
                  </Text>
                  <InlineHelpIcon
                    title={t('chat.branchControlTimelineTitle')}
                    body={t('chat.branchControlHelpHistory')}
                    ariaLabel={t('chat.branchControlHelpHistory')}
                  />
                </div>
                {!isSelectedActive ? (
                  <Text className={styles.timelineReadonlyHint}>{t('chat.branchControlViewOnlyTimeline')}</Text>
                ) : null}
              </div>
              <div className={styles.navRow}>
                {!isSelectedActive ? (
                  <button
                    type="button"
                    className={styles.navTextButton}
                    disabled={locked}
                    onClick={() => run(() => switchSessionBranch(selectedBranchId))}
                  >
                    {t('chat.branchControlSwitchBranch')}
                  </button>
                ) : null}
                {!selectedTimeline.checkpoints.isEmpty && isSelectedActive ? (
                  <>
                    <button
                      type="button"
                      className={styles.navButton}
                      disabled={!canBack}
                      aria-label={t('chat.checkpointBack')}
                      title={t('chat.checkpointBack')}
                      onClick={() => run(() => travelStepBack(options))}
                    >
                      <CaretLeftIcon size={14} weight="bold" />
                    </button>
                    <button
                      type="button"
                      className={styles.navButton}
                      disabled={!canForward}
                      aria-label={t('chat.checkpointForward')}
                      title={t('chat.checkpointForward')}
                      onClick={() => run(() => travelStepForward(options))}
                    >
                      <CaretRightIcon size={14} weight="bold" />
                    </button>
                    {traveling ? (
                      <button
                        type="button"
                        className={styles.navTextButton}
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
                <Text className={styles.timelineScrollEmpty}>{t('chat.branchControlEmpty')}</Text>
              ) : (
                <ul className={styles.timeline}>
                  <li className={styles.timelineItem}>
                    <span className={styles.rail} aria-hidden="true">
                      <span className={cx('railDot', 'railDotHead', isSelectedActive && !traveling && 'railDotActive')} />
                      <span className={styles.railLine} />
                    </span>
                    <button
                      type="button"
                      className={cx('timelineButton', isSelectedActive && !traveling && 'timelineButtonActive')}
                      disabled={!timelineInteractive || !traveling}
                      title={t('chat.checkpointReturnToLatest')}
                      onClick={() => run(() => travelToHead(options))}
                    >
                      <div className={styles.timelineRowTop}>
                        <span className={styles.timelineLabel}>{t('chat.branchControlHeadLabel')}</span>
                        {isSelectedActive && !traveling ? <CheckIcon size={11} weight="bold" /> : null}
                      </div>
                    </button>
                  </li>

                  {orderedCheckpoints.map((checkpoint, index) => {
                    const isActive =
                      isSelectedActive && checkpoint.id === selectedTimeline.activeCheckpointId
                    const isLast = index === orderedCheckpoints.length - 1
                    return (
                      <li
                        key={checkpoint.id}
                        className={cx('timelineItem', isLast && 'timelineItemLast')}
                      >
                        <span className={styles.rail} aria-hidden="true">
                          <span className={cx('railDot', isActive && 'railDotActive')} />
                          <span className={styles.railLine} />
                        </span>
                        <button
                          type="button"
                          className={cx('timelineButton', isActive && 'timelineButtonActive')}
                          disabled={!timelineInteractive}
                          onClick={() => run(() => travelToCheckpoint(checkpoint.id, options))}
                        >
                          <div className={styles.timelineRowTop}>
                            <span className={styles.timelineLabel} title={checkpoint.label}>
                              {checkpoint.label}
                            </span>
                            <span className={styles.timelineMeta}>
                              {formatTimelineTime(checkpoint.createdAt)}
                            </span>
                            {isActive ? <CheckIcon size={11} weight="bold" /> : null}
                          </div>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      </AnchoredPopover>

      {contextMenu && contextBranch
        ? createPortal(renderContextMenu(), document.body)
        : null}

      <Dialog open={isPresent(namePrompt)} onOpenChange={(next) => !next && setNamePrompt(null)}>
        <DialogContent className={styles.nameDialog}>
          <DialogHeader>
            <DialogTitle>
              {namePrompt?.kind === 'rename'
                ? t('chat.branchNamePromptRename')
                : t('chat.branchNamePromptCreate')}
            </DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={nameDraft}
            placeholder={t('chat.branchNamePromptPlaceholder')}
            onChange={(event) => setNameDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                submitNamePrompt()
              }
            }}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setNamePrompt(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="default"
              disabled={nameDraft.replace(/\s+/g, ' ').trim().isBlank}
              onClick={submitNamePrompt}
            >
              {namePrompt?.kind === 'rename' ? t('chat.branchRename') : t('chat.branchCreate')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

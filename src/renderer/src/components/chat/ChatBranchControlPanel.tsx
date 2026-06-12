import { type CSSProperties, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowsLeftRightIcon,
  CheckIcon,
  ClockCounterClockwiseIcon,
  PencilSimpleIcon,
  PlusIcon,
  QuestionMarkIcon,
  TrashIcon,
  TreeStructureIcon,
} from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { Switch } from '@velaros/ui/primitives/forms/Switch'
import { AnchoredPopover } from '@velaros/ui/primitives/overlays/AnchoredPopover'
import { BubbleTooltip } from '@velaros/ui/primitives/overlays/Tooltip'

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
  canCreateBranchFrom,
  SessionBranchMaxDepth,
  SessionBranchMaxRetained,
} from '@hooks/chat/state/session/sessionBranchTree.pure'
import { useChatBranchControlViewModel } from '@hooks/chat/state/useChatBranchControlViewModel'
import { mapBranchTimelineLatestFirst, shouldShowBranchControl } from '@utils/chat/chatBranchControl.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { StructureTreeView } from '@/components/tree/StructureTreeView'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/ChatBranchControl.module.css'

export { shouldShowBranchControl }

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

interface ChatBranchControlPanelProps {
  variant?: 'composer' | 'topbar'
  initialOpen?: boolean
}

export function ChatBranchControlPanel({
  initialOpen = false,
  variant = 'composer',
}: ChatBranchControlPanelProps = {}): Nullable<ReactElement> {
  const { t } = useI18n()
  const viewModel = useChatBranchControlViewModel({ initialOpen })

  if (!viewModel.visible) return null

  const historyTitle = viewModel.showBranches
    ? t('chat.branchControlTitle')
    : t('chat.checkpointHistory', {
        total: String(viewModel.currentSession.checkpoints.checkpoints.length),
      })
  const anchorLabel = isTimeTraveling(viewModel.currentSession.checkpoints)
    ? `${historyTitle} · ${t('chat.checkpointTraveling', {
        position: String(activeCheckpointIndex(viewModel.currentSession.checkpoints) + 1),
        total: String(viewModel.currentSession.checkpoints.checkpoints.length),
      })}`
    : historyTitle
  const selectedTimeline = viewModel.selectedTimeline
  const AnchorIcon = viewModel.showBranches ? TreeStructureIcon : ClockCounterClockwiseIcon

  const renderContextMenu = (): Nullable<ReactElement> => {
    if (!viewModel.contextMenu || !viewModel.contextBranch) return null
    const branch = viewModel.contextBranch
    const isActive = branch.id === viewModel.currentSession.activeBranchId
    const forkLimit = canCreateBranchFrom(viewModel.currentSession, branch.id)
    const canDelete =
      !viewModel.locked && !isMainBranch(branch) && !isActive && !branchHasChildren(viewModel.currentSession.branches, branch.id)

    return (
      <div
        ref={viewModel.contextMenuRef}
        className={styles.contextMenu}
        style={{ left: viewModel.contextMenu.x, top: viewModel.contextMenu.y }}
        onPointerDown={(event) => event.stopPropagation()}
        role="toolbar"
        aria-label={t('chat.branchControlTitle')}
      >
        <button
          type="button"
          className={styles.menuIcon}
          disabled={viewModel.locked || isActive}
          aria-label={t('chat.branchSwitch')}
          title={t('chat.branchSwitch')}
          onClick={() => {
            viewModel.setContextMenu(null)
            viewModel.run(() => viewModel.switchSessionBranch(branch.id, viewModel.options))
          }}
        >
          <ArrowsLeftRightIcon size={14} weight="bold" />
        </button>
        <button
          type="button"
          className={styles.menuIcon}
          disabled={viewModel.locked || !forkLimit.allowed}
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
          onClick={() => viewModel.openCreatePrompt(branch.id)}
        >
          <PlusIcon size={14} weight="bold" />
        </button>
        <button
          type="button"
          className={styles.menuIcon}
          disabled={viewModel.locked}
          aria-label={t('chat.branchRename')}
          title={t('chat.branchRename')}
          onClick={() => viewModel.openRenamePrompt(branch)}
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
            viewModel.setContextMenu(null)
            viewModel.run(() => viewModel.deleteSessionBranch(branch.id))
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
        open={viewModel.open}
        onOpenChange={viewModel.setOpen}
        className={styles.panel}
        side={variant === 'topbar' ? 'bottom' : 'top'}
        align="start"
        sideOffset={variant === 'topbar' ? 6 : 8}
        style={BranchPanelStyle}
        widthStrategy="content"
        onInteractOutside={viewModel.preventPopoverDismiss}
        anchor={({ getAnchorProps }) => (
          <IconButton
            {...getAnchorProps<HTMLButtonElement>()}
            label={anchorLabel}
            size={variant === 'topbar' ? 'icon-sm' : 'icon'}
            className={cx(
              'anchor',
              variant === 'topbar' && 'anchorTopBar',
              isTimeTraveling(viewModel.currentSession.checkpoints) && 'anchorTraveling'
            )}
          >
            <AnchorIcon size={16} weight="bold" className={styles.anchorIcon} />
          </IconButton>
        )}
      >
        <div className={styles.panelShell}>
          <div className={styles.panelHeader}>
            <div className={styles.panelTitleRow}>
              <Text className={styles.panelTitle}>{historyTitle}</Text>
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
            {viewModel.traveling ? <span className={styles.travelingBadge}>{t('chat.checkpointTravelingShort')}</span> : null}
          </div>

          <div className={styles.panelBody}>
            {viewModel.showBranches ? (
              <div className={styles.canvasColumn}>
                <StructureTreeView
                  className={styles.structureTree}
                  layout={viewModel.treeLayout}
                  activeNodeId={viewModel.currentSession.activeBranchId}
                  selectedNodeId={viewModel.selectedBranchId ?? ''}
                  ariaLabel={t('chat.branchControlSessionBranchTitle')}
                  getNodeLabel={(nodeId) => {
                    const branch = viewModel.branches.find((item) => item.id === nodeId)
                    return branch ? getBranchDisplayName(branch) : nodeId
                  }}
                  onSelectNode={viewModel.handleSelectBranchNode}
                  onContextMenuNode={viewModel.openContextMenu}
                  zoomInLabel={t('browser.zoomIn')}
                  zoomOutLabel={t('browser.zoomOut')}
                  resetZoomLabel={t('browser.resetZoom')}
                />
              </div>
            ) : null}
          </div>

          {viewModel.showRestoreFilesControl ? (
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
                checked={viewModel.restoreFiles}
                disabled={viewModel.locked || !viewModel.canToggleRestoreFiles}
                aria-label={t('chat.checkpointRestoreFiles')}
                onCheckedChange={viewModel.setRestoreFiles}
              />
            </div>
          ) : null}

          {viewModel.showTimeline && selectedTimeline ? (
            <div className={styles.timelineFlyout}>
              <div className={styles.timelineHeader}>
                <Text className={styles.timelineBranchName} truncate>
                  {viewModel.selectedBranch ? getBranchDisplayName(viewModel.selectedBranch) : t('chat.branchMenu')}
                </Text>
                {!viewModel.isSelectedActive ? (
                  <button
                    type="button"
                    className={styles.iconChip}
                    disabled={viewModel.locked}
                    aria-label={t('chat.branchControlSwitchBranch')}
                    title={t('chat.branchControlSwitchBranch')}
                    onClick={() => {
                      const detailBranchId = viewModel.detailBranchId
                      if (!detailBranchId) return
                      viewModel.run(() => viewModel.switchSessionBranch(detailBranchId, viewModel.options))
                    }}
                  >
                    <ArrowsLeftRightIcon size={12} weight="bold" />
                  </button>
                ) : null}
              </div>

              <div className={styles.timelineScroll}>
                {selectedTimeline.checkpoints.isEmpty ? (
                  <Text className={styles.timelineEmpty}>{t('chat.branchControlEmpty')}</Text>
                ) : (
                  <ul className={styles.timeline}>
                    <li className={styles.timelineItem}>
                      <span className={cx('railDot', 'railDotHead', viewModel.isSelectedActive && !viewModel.traveling && 'railDotActive')} />
                      <button
                        type="button"
                        className={cx('timelineRow', viewModel.isSelectedActive && !viewModel.traveling && 'timelineRowActive')}
                        disabled={!viewModel.timelineInteractive || !viewModel.traveling}
                        onClick={() => viewModel.run(() => viewModel.travelToHead(viewModel.options))}
                      >
                        <span className={styles.timelineLabel}>{t('chat.branchControlHeadLabel')}</span>
                        {viewModel.isSelectedActive && !viewModel.traveling ? <CheckIcon size={10} weight="bold" /> : null}
                      </button>
                    </li>
                    {mapBranchTimelineLatestFirst(selectedTimeline.checkpoints, (checkpoint) => {
                      const isActive =
                        viewModel.isSelectedActive && checkpoint.id === selectedTimeline.activeCheckpointId
                      return (
                        <li key={checkpoint.id} className={styles.timelineItem}>
                          <span className={cx('railDot', isActive && 'railDotActive')} />
                          <button
                            type="button"
                            className={cx('timelineRow', isActive && 'timelineRowActive')}
                            disabled={!viewModel.timelineInteractive}
                            onClick={() => viewModel.run(() => viewModel.travelToCheckpoint(checkpoint.id, viewModel.options))}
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

          {viewModel.namePrompt ? (
            <div
              ref={viewModel.namePromptRef}
              className={styles.namePromptOverlay}
              onPointerDown={(event) => {
                event.stopPropagation()
                if (event.target === event.currentTarget) {
                  viewModel.setNamePrompt(null)
                }
              }}
            >
              <div className={styles.namePromptCard}>
                <Text className={styles.namePromptTitle}>
                  {viewModel.namePrompt.kind === 'rename'
                    ? t('chat.branchNamePromptRename')
                    : t('chat.branchNamePromptCreate')}
                </Text>
                <Input
                  autoFocus
                  size="sm"
                  value={viewModel.nameDraft}
                  placeholder={t('chat.branchNamePromptPlaceholder')}
                  onChange={(event) => viewModel.setNameDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      viewModel.submitNamePrompt()
                    } else if (event.key === 'Escape') {
                      event.preventDefault()
                      viewModel.setNamePrompt(null)
                    }
                  }}
                />
                <div className={styles.namePromptActions}>
                  <Button variant="ghost" size="sm" onClick={() => viewModel.setNamePrompt(null)}>
                    {t('common.cancel')}
                  </Button>
                  <Button
                    variant="default"
                    size="sm"
                    disabled={viewModel.nameDraft.replace(/\s+/g, ' ').trim().isBlank}
                    onClick={viewModel.submitNamePrompt}
                  >
                    {viewModel.namePrompt.kind === 'rename' ? t('chat.branchRename') : t('chat.branchCreate')}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </AnchoredPopover>

      {viewModel.contextMenu && viewModel.contextBranch ? createPortal(renderContextMenu(), document.body) : null}
    </>
  )
}

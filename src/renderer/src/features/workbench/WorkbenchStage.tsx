/** 聊天、文件和定时任务共用可调整宽度的工作台侧栏。 */
import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { ArrowsInSimpleIcon } from '@phosphor-icons/react/dist/csr/ArrowsInSimple'
import { ArrowsOutSimpleIcon } from '@phosphor-icons/react/dist/csr/ArrowsOutSimple'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import type { useWorkbenchStageLayout } from './useWorkbenchStageLayout'

import styles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

interface StageProps {
  layout: ReturnType<typeof useWorkbenchStageLayout>
  open: boolean
  hasStage: boolean
  expanded: boolean
  onExpand(expanded: boolean): void
  onClose(): void
  panelLabel: string
  panelTitle?: string
  tabHostRef?: (node: Nullable<HTMLDivElement>) => void
  railRef?: (node: Nullable<HTMLDivElement>) => void
  expandLabel: string
  closeLabel: string
  resizeLabel: string
  toolbar?: ReactNode
  rail: ReactNode
  children: ReactNode
}

export function WorkbenchStage({
  layout,
  open,
  hasStage,
  expanded,
  onExpand,
  onClose,
  panelLabel,
  panelTitle,
  tabHostRef,
  railRef,
  expandLabel,
  closeLabel,
  resizeLabel,
  toolbar,
  rail,
  children,
}: StageProps): ReactElement {
  return (
    <section className={styles.root}>
      <div
        ref={layout.contentRef}
        className={styles.content}
        data-has-stage={hasStage}
        data-workspace-stage-expanded={expanded && open}
        data-workspace-stage-open={open}
        style={{ '--chat-workspace-rail-width': `${layout.chatRailWidth}px` } as CSSProperties}
      >
        <div ref={railRef} className={styles.chatRail}>
          {rail}
        </div>
        {hasStage && (
          <>
            <div
              className={styles.workspaceStageResizeHandle}
              data-chat-workspace-stage-splitter="true"
              role="separator"
              aria-orientation="vertical"
              aria-label={resizeLabel}
              tabIndex={0}
              aria-valuemin={layout.minChatRailWidth}
              aria-valuemax={layout.maxChatRailWidth}
              aria-valuenow={Math.round(layout.chatRailWidth)}
              onKeyDown={layout.onStageResizeKeyDown}
              onDoubleClick={layout.resetStageWidth}
              onPointerDown={layout.onStageResizePointerDown}
            />
            <div
              ref={layout.stagePaneRef}
              className={styles.stagePane}
              role="region"
              aria-label={panelLabel}
            >
              <header className={styles.fileStageHeader}>
                {tabHostRef && <div className={styles.stageTabs} ref={tabHostRef} />}
                <span title={panelTitle ?? panelLabel}>{panelLabel}</span>
                <div className={styles.stageActions}>
                  {toolbar}
                  <IconButton
                    size="icon-sm"
                    variant="ghost"
                    label={expandLabel}
                    title={expandLabel}
                    aria-pressed={expanded}
                    onClick={() => onExpand(!expanded)}
                  >
                    {expanded ? (
                      <ArrowsInSimpleIcon size={16} />
                    ) : (
                      <ArrowsOutSimpleIcon size={16} />
                    )}
                  </IconButton>
                  <IconButton
                    size="icon-sm"
                    variant="ghost"
                    label={closeLabel}
                    title={closeLabel}
                    onClick={onClose}
                  >
                    <XIcon size={16} />
                  </IconButton>
                </div>
              </header>
              {children}
            </div>
          </>
        )}
      </div>
    </section>
  )
}

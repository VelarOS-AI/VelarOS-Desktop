import { memo, type ReactElement, type ReactNode, useMemo, useState } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react'

import { CopyButton } from '@velaros/ui-velar'

import type { ToolCallBlock as ToolCallBlockType } from '@shared/types'
import { ToolResultSummaryList } from '@components/business/tool-result'
import {
  getMergedCommandCopyValue,
  getMergedToolDetails,
} from '@components/chat/conversation/models/messageBubbleToolModel'
import { ToolCallBlock } from '@components/debug'
import { useDisclosurePresence } from '@hooks/ui/useDisclosurePresence'
import { StyleUtils } from '@utils/style/style.utils'
import { inferToolLeadingKind } from '@utils/tool/inferToolLeadingKind'
import { getToolActivityGroupSummary } from '@utils/tool/toolActivitySummary.utils'
import {
  type MergedToolCallGroup,
  mergeToolCallGroups,
} from '@utils/tool/toolCallRenderGrouping.utils'
import {
  getMergedToolGroupStatusLabel,
  getToolDescription,
  getToolDisplayName,
} from '@utils/tool/toolCallSummary.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)
const MERGED_TOOL_DETAIL_PREVIEW_LIMIT = 3
const EmptyToolActivityBlocks: ToolCallBlockType[] = []

export function ToolActivityDisclosure({
  blocks,
  children,
  defaultExpanded = false,
  isRunning,
  label,
}: {
  blocks?: ToolCallBlockType[]
  children: ReactNode
  defaultExpanded?: boolean
  isRunning?: boolean
  label?: string
}): ReactElement {
  const { t, locale } = useI18n()
  const [expanded, setExpanded] = useState(defaultExpanded)
  const { mounted: isMounted, visible: isVisible } = useDisclosurePresence(expanded)
  const activityBlocks = blocks ?? EmptyToolActivityBlocks
  const hasRunningTool = isRunning ?? activityBlocks.some((block) => block.isRunning)
  const summary = useMemo(
    () =>
      activityBlocks.length > 0 ? getToolActivityGroupSummary(activityBlocks, locale) : undefined,
    [activityBlocks, locale]
  )
  const displayLabel = label || summary || t('chat.toolCalls')

  return (
    <div className={styles.toolActivityDisclosure}>
      <button
        type="button"
        className={cx('toolActivityToggle', hasRunningTool && 'toolActivityToggleRunning')}
        aria-expanded={expanded}
        title={displayLabel}
        onClick={() => setExpanded((value) => !value)}
      >
        {hasRunningTool && <span className={styles.runningStatusDot} aria-hidden="true" />}
        <span className={styles.toolActivityLabel}>{displayLabel}</span>
        <CaretRightIcon
          size={14}
          weight="bold"
          className={cx('toolActivityChevron', expanded && 'toolActivityChevronExpanded')}
          aria-hidden="true"
        />
      </button>
      {isMounted && (
        <div
          className={cx(
            'toolActivityBodyShell',
            expanded && isVisible && 'toolActivityBodyShellExpanded'
          )}
          aria-hidden={!isVisible}
        >
          <div className={styles.toolActivityBodyFrame}>
            <div className={styles.toolActivityBody}>{children}</div>
          </div>
        </div>
      )}
    </div>
  )
}

function ToolCallGroupInner({
  blocks,
  sessionId,
  planUpdateIndexByToolCallId,
  formatPathForDisplay,
}: {
  blocks: ToolCallBlockType[]
  sessionId: string
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  formatPathForDisplay?: (path: string) => string
}): ReactElement {
  const mergedGroups = useMemo(() => mergeToolCallGroups(blocks), [blocks])

  return (
    <div className={styles.toolGroupBody}>
      {mergedGroups.map((group) => (
        <MergedToolCallRow
          key={group.key}
          group={group}
          sessionId={sessionId}
          planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
          formatPathForDisplay={formatPathForDisplay}
        />
      ))}
    </div>
  )
}

function MergedToolCallRowInner({
  group,
  sessionId,
  planUpdateIndexByToolCallId,
  formatPathForDisplay,
}: {
  group: MergedToolCallGroup
  sessionId: string
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  formatPathForDisplay?: (path: string) => string
}): ReactElement {
  const { locale, t } = useI18n()
  const count = group.blocks.length
  const details = getMergedToolDetails(group.blocks, formatPathForDisplay, locale)
  const visibleDetails = details.slice(0, MERGED_TOOL_DETAIL_PREVIEW_LIMIT)
  const hasMoreDetails = details.length > visibleDetails.length
  const detailSeparator = t('common.shortListSeparator')
  const fallbackDetail = getToolDescription(group.representative, locale, formatPathForDisplay)
  const detailText = visibleDetails.join(detailSeparator) || fallbackDetail
  const displayName = getToolDisplayName(group.toolName, locale)
  const commandCopyValue = getMergedCommandCopyValue(group)
  const statusLabel = getMergedToolGroupStatusLabel(group.blocks, locale)
  const title = [displayName, details.join(detailSeparator), `×${count}`]
    .filter((value) => !value.isBlank)
    .join(' ')
  const planUpdateIndex = planUpdateIndexByToolCallId?.get(group.representative.toolCallId)

  if (count <= 1) return (
      <div className={styles.toolGroupRow}>
        <ToolCallBlock
          block={group.representative}
          compact
          sessionId={sessionId}
          planUpdateIndex={planUpdateIndex}
          formatPathForDisplay={formatPathForDisplay}
        />
      </div>
    )

  return (
    <ToolResultSummaryList
      className={styles.toolGroupRow}
      aria-label={displayName}
      items={[
        {
          id: group.representative.toolCallId,
          kind: inferToolLeadingKind(group.toolName),
          tone: 'success',
          title,
          label: displayName,
          detail: optionalWhenLazy(detailText, () => (
            <>
              {detailText}
              {hasMoreDetails ? <span className={styles.mergedToolCallEllipsis}>…</span> : null}
            </>
          )),
          detailTitle: details.join(detailSeparator) || fallbackDetail || undefined,
          statusLabel: statusLabel ?? `×${count}`,
          statusTitle: statusLabel ?? `×${count}`,
          actionLayout: optionalWhenLazy(commandCopyValue, () => 'overlay'),
          action: optionalWhen(commandCopyValue, ((
            <CopyButton
              value={toOptional(commandCopyValue) ?? ''}
              label={t('chat.commandCopy')}
              copiedLabel={t('chat.codeBlockCopied')}
            />
          ))),
        },
      ]}
    />
  )
}

export const ToolCallGroup = memo(ToolCallGroupInner)
export const MergedToolCallRow = memo(MergedToolCallRowInner)

ToolCallGroup.displayName = 'ToolCallGroup'
MergedToolCallRow.displayName = 'MergedToolCallRow'

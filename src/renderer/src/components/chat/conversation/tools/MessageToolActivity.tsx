import {
  lazy,
  memo,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { CaretRightIcon, SpinnerGapIcon } from '@phosphor-icons/react'

import type { ToolCallBlock as ToolCallBlockType } from '@velaros/core/types'
import { CopyButton } from '@velaros/ui/product/buttons/CopyButton'

import { ToolResultSummaryList } from '@components/business/tool-result'
import {
  getMergedCommandCopyValue,
  getMergedToolDetails,
} from '@components/chat/conversation/models/messageBubbleToolModel'
import type { ToolCallBlock } from '@components/debug/toolRenders/ToolCallBlock'
import { useDisclosurePresence } from '@hooks/ui/useDisclosurePresence'
import { useTimerScope } from '@hooks/ui/useTimerScope'
import { AutoScrollSuspendEventName } from '@utils/dom/scrollBehavior.utils'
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

type ToolCallBlockModule = {
  ToolCallBlock: typeof ToolCallBlock
}

let toolCallBlockModulePromise: Nullable<Promise<ToolCallBlockModule>> = null
let toolCallBlockModuleLoaded = false

function loadToolCallBlockModule(): Promise<ToolCallBlockModule> {
  toolCallBlockModulePromise ??= import('@components/debug/toolRenders/ToolCallBlock')
    .then((module) => {
      toolCallBlockModuleLoaded = true
      return module
    })
    .catch((error: unknown) => {
      toolCallBlockModulePromise = null
      throw error
    })

  return toolCallBlockModulePromise
}

export function preloadToolActivityRenderer(): Promise<void> {
  return loadToolCallBlockModule().then(() => undefined)
}

function isToolActivityRendererLoaded(): boolean {
  return toolCallBlockModuleLoaded
}

export function shouldInitiallyExpandToolActivityDisclosure({
  autoCollapseOnMount,
  defaultExpanded,
  shouldKeepExpanded,
}: {
  autoCollapseOnMount: boolean
  defaultExpanded: boolean
  shouldKeepExpanded: boolean
}): boolean {
  return autoCollapseOnMount || defaultExpanded || shouldKeepExpanded
}

const LazyToolCallBlock = lazy(async () =>
  loadToolCallBlockModule().then((module) => ({
    default: module.ToolCallBlock,
  }))
)

export function ToolActivityDisclosure({
  blocks,
  children,
  autoCollapseOnMount = false,
  defaultExpanded = false,
  isRunning,
  keepExpanded = false,
  label,
}: {
  blocks?: ToolCallBlockType[]
  children: ReactNode | (() => ReactNode)
  autoCollapseOnMount?: boolean
  defaultExpanded?: boolean
  isRunning?: boolean
  keepExpanded?: boolean
  label?: string
}): ReactElement {
  const { t, locale } = useI18n()
  const activityBlocks = blocks ?? EmptyToolActivityBlocks
  const hasRunningTool = isRunning ?? activityBlocks.some((block) => block.isRunning)
  const shouldKeepExpanded = keepExpanded || hasRunningTool
  const shouldAutoCollapseAfterMountRef = useRef(autoCollapseOnMount && !shouldKeepExpanded)
  const shouldAutoCollapseAfterMount = shouldAutoCollapseAfterMountRef.current
  // 刚结束流式的「已处理」组会以新容器挂载。先继承展开态，待浏览器至少绘制一帧后再
  // 切到折叠态，CSS 才有真实的起止状态可用于播放收起动画。
  const shouldInitiallyExpand = shouldInitiallyExpandToolActivityDisclosure({
    autoCollapseOnMount: shouldAutoCollapseAfterMount,
    defaultExpanded,
    shouldKeepExpanded,
  })
  const [expanded, setExpanded] = useState(shouldInitiallyExpand)
  const [contentRequested, setContentRequested] = useState(shouldInitiallyExpand)
  const [contentLoadPending, setContentLoadPending] = useState(false)
  const mountedRef = useRef(true)
  const lastHasRunningToolRef = useRef(hasRunningTool)
  const lastShouldKeepExpandedRef = useRef(shouldKeepExpanded)
  const timers = useTimerScope('ToolActivityDisclosure')
  const { mounted: isMounted, visible: isVisible } = useDisclosurePresence(expanded)
  const lazyChildren = isFunction(children) ? (children as () => ReactNode) : null
  const eagerChildren: ReactNode = lazyChildren ? null : (children as ReactNode)
  const contentIsLazy = isPresent(lazyChildren)
  const shouldShowContentSpinner = contentLoadPending
  const summary = useMemo(
    () =>
      activityBlocks.length > 0 ? getToolActivityGroupSummary(activityBlocks, locale) : undefined,
    [activityBlocks, locale]
  )
  const displayLabel = label || summary || t('chat.toolCalls')

  useEffect(() => {
    mountedRef.current = true

    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const wasRunning = lastHasRunningToolRef.current
    const wasKeptExpanded = lastShouldKeepExpandedRef.current
    lastHasRunningToolRef.current = hasRunningTool
    lastShouldKeepExpandedRef.current = shouldKeepExpanded

    // 运行中：默认展开，让用户看到当前正在执行的工具活动；agent 仍在执行时也保持展开，
    // 但绿点只由 hasRunningTool 控制。
    if (shouldKeepExpanded) {
      if (!expanded) setExpanded(true)
      if (!contentRequested) setContentRequested(true)
      return
    }

    // 运行 → 已处理：自动折叠收起（之前的 WIP 误删了这段，导致执行完也一直摊开着）。
    if ((wasRunning || wasKeptExpanded) && expanded) {
      setExpanded(false)
    }
  }, [contentRequested, expanded, hasRunningTool, shouldKeepExpanded])

  useEffect(() => {
    if (!shouldAutoCollapseAfterMount) return

    let collapseFrame: ReturnType<typeof timers.nextFrame> | undefined
    const paintedExpandedFrame = timers.nextFrame(
      () => {
        collapseFrame = timers.nextFrame(
          () => {
            collapseFrame = undefined
            setExpanded(false)
          },
          { label: 'collapse processed tool activity' }
        )
      },
      { label: 'paint expanded processed tool activity' }
    )

    return () => {
      paintedExpandedFrame.cancel()
      collapseFrame?.cancel()
    }
  }, [shouldAutoCollapseAfterMount, timers])

  useEffect(() => {
    if (contentRequested && contentIsLazy) {
      void preloadToolActivityRenderer()
    }
  }, [contentIsLazy, contentRequested])

  const requestToolActivityContent = (): void => {
    if (!contentIsLazy || contentRequested) return

    setContentRequested(true)
    void preloadToolActivityRenderer()
  }

  const handleToggleClick = (event: MouseEvent<HTMLButtonElement>): void => {
    event.currentTarget.dispatchEvent(new Event(AutoScrollSuspendEventName, { bubbles: true }))

    if (expanded) {
      setExpanded(false)
      return
    }

    if (!contentIsLazy) {
      setExpanded(true)
      return
    }

    setContentRequested(true)

    if (isToolActivityRendererLoaded()) {
      setExpanded(true)
      return
    }

    setContentLoadPending(true)
    preloadToolActivityRenderer()
      .then(() => {
        if (!mountedRef.current) return

        setExpanded(true)
      })
      .catch(() => {
        if (!mountedRef.current) return

        setExpanded(true)
      })
      .finally(() => {
        if (!mountedRef.current) return

        setContentLoadPending(false)
      })
  }

  return (
    <div className={styles.toolActivityDisclosure}>
      <button
        type="button"
        className={cx('toolActivityToggle', hasRunningTool && 'toolActivityToggleRunning')}
        aria-expanded={expanded}
        title={displayLabel}
        onPointerEnter={requestToolActivityContent}
        onPointerDown={requestToolActivityContent}
        onFocus={requestToolActivityContent}
        onClick={handleToggleClick}
      >
        {hasRunningTool && <span className={styles.runningStatusDot} aria-hidden="true" />}
        {shouldShowContentSpinner && (
          <SpinnerGapIcon size={12} className={styles.toolActivityLoadingIcon} aria-hidden="true" />
        )}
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
            <div className={styles.toolActivityBody}>
              {lazyChildren ? optionalWhenLazy(contentRequested, lazyChildren) : eagerChildren}
            </div>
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
  let detailText = ''
  const visibleDetailCount = Math.min(details.length, MERGED_TOOL_DETAIL_PREVIEW_LIMIT)
  const hasMoreDetails = details.length > visibleDetailCount
  const detailSeparator = t('common.shortListSeparator')
  for (let index = 0; index < visibleDetailCount; index += 1) {
    const detail = details[index]
    if (!detail) continue

    detailText = detailText ? `${detailText}${detailSeparator}${detail}` : detail
  }
  const fallbackDetail = getToolDescription(group.representative, locale, formatPathForDisplay)
  const displayName = getToolDisplayName(group.toolName, locale)
  const commandCopyValue = getMergedCommandCopyValue(group)
  const statusLabel = getMergedToolGroupStatusLabel(group.blocks, locale)
  const detailsText = details.join(detailSeparator)
  let title = ''
  const appendTitlePart = (value: string): void => {
    if (value.isBlank) return

    title = title ? `${title} ${value}` : value
  }

  if (!detailText) detailText = fallbackDetail ?? ''
  appendTitlePart(displayName)
  appendTitlePart(detailsText)
  appendTitlePart(`×${count}`)
  const planUpdateIndex = planUpdateIndexByToolCallId?.get(group.representative.toolCallId)

  if (count <= 1)
    return (
      <div className={styles.toolGroupRow}>
        <Suspense fallback={null}>
          <LazyToolCallBlock
            block={group.representative}
            compact
            sessionId={sessionId}
            planUpdateIndex={planUpdateIndex}
            formatPathForDisplay={formatPathForDisplay}
          />
        </Suspense>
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
              {hasMoreDetails && <span className={styles.mergedToolCallEllipsis}>…</span>}
            </>
          )),
          detailTitle: details.join(detailSeparator) || fallbackDetail || undefined,
          statusLabel: statusLabel ?? `×${count}`,
          statusTitle: statusLabel ?? `×${count}`,
          actionLayout: optionalWhenLazy(commandCopyValue, () => 'overlay'),
          action: optionalWhen(
            commandCopyValue,
            <CopyButton
              value={toOptional(commandCopyValue) ?? ''}
              label={t('chat.commandCopy')}
              copiedLabel={t('chat.codeBlockCopied')}
            />
          ),
        },
      ]}
    />
  )
}

export const ToolCallGroup = memo(ToolCallGroupInner)
export const MergedToolCallRow = memo(MergedToolCallRowInner)

ToolCallGroup.displayName = 'ToolCallGroup'
MergedToolCallRow.displayName = 'MergedToolCallRow'

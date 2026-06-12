import React, { memo, useMemo } from 'react'
import {
  FileMagnifyingGlassIcon,
  NotePencilIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'

import type { ToolCallBlock } from '@velaros/core/types'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Flex } from '@velaros/ui/primitives/layout/Flex'
import { Stack } from '@velaros/ui/primitives/layout/Stack'
import { CompactToolRow } from '@velaros/ui/product/layout/CompactToolRow'
import { ToolDisclosureCard } from '@velaros/ui/product/layout/ToolDisclosureCard'

import { useBatchEditPreviews } from '@hooks/chat/toolRender/useBatchEditPreviews'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { getToolDisplayName, getToolStatusLabel } from '@utils/tool/toolCallSummary.utils'
import { useI18n } from '@/i18n'

import { BatchEditPreviewList } from './BatchEditPreviewList'
import { buildBatchEditModel, buildSummaryParts, getErrorMessage } from './batchEditRenderModel'

import styles from '@/styles/components/debug/toolRenders/fileChange/FileChangeToolRender.module.css'

const BatchEditToolRender = memo(
  ({
    block,
    compact = false,
    sessionId,
    formatPathForDisplay,
  }: {
    block: ToolCallBlock
    compact?: boolean
    sessionId?: string
    formatPathForDisplay?: (path: string) => string
  }): React.ReactElement => {
    const { locale, t } = useStableGlobalMessageTranslate()
    const displayName = getToolDisplayName(block.toolName, locale)
    const model = useMemo(
      () => buildBatchEditModel(block, formatPathForDisplay),
      [block, formatPathForDisplay]
    )
    const summaryParts = buildSummaryParts(model, t)
    const summaryText = summaryParts.join(' · ')
    const errorMessage = block.error
      ? getErrorMessage(block.error, t('chat.fileChangeErrorFallback'))
      : null

    const {
      fileChangeEntries,
      expandedChangeIds,
      toggleDiff,
      handleOpenEntry,
      handleToggleEntryChanges,
    } = useBatchEditPreviews({ model, sessionId })

    const isUnchanged =
      !block.error &&
      !block.isRunning &&
      !model.dryRun &&
      isNotNull(model.changedFiles) &&
      model.changedFiles === 0
    const tone = block.isRunning
      ? 'running'
      : block.error
        ? 'error'
        : model.dryRun
          ? 'warning'
          : isUnchanged
            ? 'neutral'
            : 'success'

    if (compact) return (
        <CompactToolRow
          tone={tone}
          icon={block.isRunning ? <SpinnerGapIcon size={12} /> : <NotePencilIcon size={12} />}
          label={displayName}
          detail={errorMessage ?? summaryText}
          detailTitle={errorMessage ?? summaryText}
          count={getToolStatusLabel(block, locale)}
        />
      )

    return (
      <ToolDisclosureCard
        className={styles.batchEditCard}
        statusTone={tone}
        statusIcon={
          block.isRunning ? (
            <SpinnerGapIcon size={13} className={styles.spinIcon} />
          ) : optionalWhenLazy((block.error || model.dryRun), () => (
            <WarningCircleIcon size={13} weight="fill" />
          ))
        }
        leadingIcon={<NotePencilIcon size={12} className={styles.fileIcon} />}
        title={displayName}
        subtitle={
          optionalWhenLazy(errorMessage, () => (
            <Paragraph spacing="none" className={styles.errorText} title={errorMessage as string}>
              {errorMessage}
            </Paragraph>
          ))
        }
        defaultOpen={false}
        lazyContent={false}
        contentMaxHeight="none"
      >
        <Stack className={styles.batchEditBody} gap="xs">
          <BatchEditPreviewList
            model={model}
            entries={fileChangeEntries}
            expandedKeys={expandedChangeIds}
            formatPathForDisplay={formatPathForDisplay}
            onOpenEntry={(entry) => {
              void handleOpenEntry(entry)
            }}
            onToggleEntry={toggleDiff}
            onToggleEntryChanges={(entry) => {
              void handleToggleEntryChanges(entry)
            }}
            isRunning={!!block.isRunning}
            t={t}
          />
        </Stack>
      </ToolDisclosureCard>
    )
  }
)

BatchEditToolRender.displayName = 'BatchEditToolRender'

// ---------------------------------------------------------------------------
// 工作区准备编辑结果展示。
// 展示已准备事务：文件列表、风险、变更行数和试运行标记。
// ---------------------------------------------------------------------------

type CompactToolTone = NonNullable<React.ComponentProps<typeof CompactToolRow>['tone']>

function isZhLocale(locale: string): boolean {
  return locale.toLowerCase().startsWith('zh')
}

function joinSummaryParts(parts: Array<Nullable<string>>): string {
  return parts.filter((part): part is string => isNonBlankString(part)).join(' · ')
}

function formatLineCount(count: number, locale: string): string {
  if (isZhLocale(locale)) return `${count} 行`
  return `${count} line${count === 1 ? '' : 's'}`
}

function formatRiskLabel(risk: Nullable<string>, locale: string): Nullable<string> {
  if (!isNonBlankString(risk)) return null

  const normalized = risk.trim().toLowerCase()
  if (!isZhLocale(locale)) return `${normalized} risk`

  const riskMap: Record<string, string> = {
    low: '低风险',
    medium: '中风险',
    high: '高风险',
    critical: '高危风险',
  }
  return riskMap[normalized] ?? `${risk} 风险`
}

function getPrepareStatusText(
  block: ToolCallBlock,
  result: Nullable<Record<string, unknown>>,
  locale: string
): Nullable<string> {
  const zh = isZhLocale(locale)
  if (block.error) return zh ? '准备失败' : 'Failed'
  if (block.isRunning) return zh ? '正在准备' : 'Preparing'
  if (isTrue(result?.skipped) || isFalse(result?.approved)) return zh ? '已取消' : 'Skipped'
  if (
    isTrue(result?.blocked) ||
    (isString(result?.status) &&
      (result?.status === 'needs_model_review' || result?.status === 'needs_model_confirmation'))
  ) return zh ? '待确认' : 'Pending confirmation'
  return null
}

function getPrepareTone(
  block: ToolCallBlock,
  result: Nullable<Record<string, unknown>>
): CompactToolTone {
  if (block.error) return 'error'
  if (isTrue(result?.skipped) || isFalse(result?.approved)) return 'neutral'
  return 'running'
}

function collectStringArray(value: unknown): string[] {
  return isArray(value) ? value.filter((entry): entry is string => isNonBlankString(entry)) : []
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)]
}

function collectAdvisoryPaths(result: Nullable<Record<string, unknown>>): string[] {
  if (!isArray(result?.advisories)) return []

  return result.advisories.flatMap((advisory) => {
    if (!advisory || !isObject(advisory)) return []
    return collectStringArray((advisory as Record<string, unknown>).paths)
  })
}

function collectOperationPaths(args: unknown): string[] {
  const operations = args && isObject(args) ? (args as Record<string, unknown>).operations : null
  if (!isArray(operations)) return []

  return operations.flatMap((item) => {
    const operationWrapper = item && isObject(item) ? (item as Record<string, unknown>) : null
    const wrapperRecord = operationWrapper
    const wrappedOperation = wrapperRecord?.operation
    const operation =
      wrappedOperation && isObject(wrappedOperation)
        ? (wrappedOperation as Record<string, unknown>)
        : operationWrapper
    if (!operation || !isObject(operation)) return []
    const record = operation as Record<string, unknown>

    return [record.path, record.from, record.to].filter((path): path is string =>
      isNonBlankString(path)
    )
  })
}

function buildTargetLabel(
  paths: string[],
  locale: string,
  formatPathForDisplay?: (path: string) => string
): { label: string; title: string } {
  if (paths.isEmpty) {
    const fallback = isZhLocale(locale) ? '未定位到文件' : 'No file target'
    return { label: fallback, title: fallback }
  }

  const displayPaths = paths.map((path) =>
    formatPathForDisplay ? formatPathForDisplay(path) : path
  )
  const firstPath = displayPaths[0] ?? ''
  const label = displayPaths.length === 1 ? firstPath : `${firstPath} +${displayPaths.length - 1}`
  return {
    label,
    title: displayPaths.join('\n'),
  }
}

const WorkspacePrepareEditRender = memo(
  ({
    block,
    compact = false,
    formatPathForDisplay,
  }: {
    block: ToolCallBlock
    compact?: boolean
    formatPathForDisplay?: (path: string) => string
  }): React.ReactElement => {
    const { locale } = useI18n()
    const displayName = getToolDisplayName(block.toolName, locale)
    const result =
      block.result && isObject(block.result)
        ? (block.result as Record<string, unknown>)
        : null
    const status = getToolStatusLabel(block, locale)

    const patches: Array<{ path?: string; changedLines?: number; risk?: string }> = isArray(
      result?.patches
    )
      ? result.patches.map((p) => {
          const patch = p && isObject(p) ? (p as Record<string, unknown>) : {}
          return {
            path: optionalWhen(isString, patch.path),
            changedLines: toOptional(numberOrNull(patch.changedLines)),
            risk: optionalWhen(isString, patch.risk),
          }
        })
      : []

    const changedFiles = uniqueStrings([
      ...collectStringArray(result?.changedFiles),
      ...patches
        .map((p) => p.path ?? '')
        .filter((value): value is string => isNonBlankString(value)),
      ...collectAdvisoryPaths(result),
      ...collectOperationPaths(block.args),
    ])

    const totalChangedLines = isNumber(result?.changedLines)
      ? result.changedLines
      : patches.reduce((sum, p) => sum + (p.changedLines ?? 0), 0)

    const risk = isString(result?.risk)
      ? result.risk
      : toNullable(patches.find((p) => isString(p.risk))?.risk)
    const isDryRun = isTrue(result?.dryRun)
    const transactionId = isString(result?.transactionId) ? result.transactionId : null
    const errorMessage = block.error ? String(block.error) : null
    const statusText = getPrepareStatusText(block, result, locale)
    const target = buildTargetLabel(changedFiles, locale, formatPathForDisplay)
    const metricText = joinSummaryParts([
      statusText,
      !patches.isEmpty || isNumber(result?.changedLines)
        ? formatLineCount(totalChangedLines, locale)
        : null,
      formatRiskLabel(risk, locale),
      isDryRun ? (isZhLocale(locale) ? '预演' : 'dry run') : null,
    ])
    const tone = getPrepareTone(block, result)
    const icon = block.isRunning ? (
      <SpinnerGapIcon size={12} className={styles.spinIcon} />
    ) : (
      <FileMagnifyingGlassIcon size={12} />
    )

    const summaryText = errorMessage
      ? errorMessage
      : block.isRunning
        ? (statusText ?? status)
        : !changedFiles.isEmpty
          ? joinSummaryParts([target.label, metricText])
          : status

    if (compact) return (
        <CompactToolRow
          icon={icon}
          label={displayName}
          detail={target.label}
          detailTitle={errorMessage ? joinSummaryParts([errorMessage, target.title]) : target.title}
          count={errorMessage ? (statusText ?? status) : metricText}
          countTitle={joinSummaryParts([
            errorMessage,
            metricText,
            transactionId ? `tx: ${transactionId}` : null,
          ])}
          tone={tone}
        />
      )

    return (
      <ToolDisclosureCard
        leadingIcon={<FileMagnifyingGlassIcon />}
        title={displayName}
        meta={summaryText}
        statusTone={tone}
        defaultOpen={!!errorMessage}
      >
        <Stack gap="xs">
          {transactionId ? (
            <Text tone="caption" className={styles.prepareFeedbackTx}>
              tx: {transactionId}
            </Text>
          ) : null}
          {!changedFiles.isEmpty ? (
            <Stack gap="none" className="w-full min-w-0">
              {changedFiles.map((path, i) => {
                const patch = patches.find((p) => p.path === path)
                return (
                  <Flex
                    key={i}
                    justify="between"
                    align="center"
                    gap="sm"
                    className={styles.prepareFeedbackRow}
                  >
                    <Text className={styles.prepareFeedbackPath}>
                      {formatPathForDisplay ? formatPathForDisplay(path) : path}
                    </Text>
                    {isPresent(patch?.changedLines) ? (
                      <Text tone="caption" className={styles.prepareFeedbackMeta}>
                        {joinSummaryParts([
                          formatLineCount(patch.changedLines, locale),
                          formatRiskLabel(patch.risk ?? risk, locale),
                        ])}
                      </Text>
                    ) : null}
                  </Flex>
                )
              })}
            </Stack>
          ) : null}
        </Stack>
      </ToolDisclosureCard>
    )
  }
)

WorkspacePrepareEditRender.displayName = 'WorkspacePrepareEditRender'

export { BatchEditToolRender, WorkspacePrepareEditRender }

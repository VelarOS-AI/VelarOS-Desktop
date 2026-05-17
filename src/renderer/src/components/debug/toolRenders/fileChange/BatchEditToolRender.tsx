import React, { memo, useMemo } from 'react'
import { CodeIcon, SpinnerGapIcon, WarningCircleIcon } from '@phosphor-icons/react'

import { Flex, Paragraph, Stack, Text } from '@velaros/ui-foundation'
import { CompactToolRow, ToolDisclosureCard } from '@velaros/ui-velar'

import type { ToolCallBlock } from '@shared/types'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { getToolDisplayName, getToolStatusLabel } from '@utils/tool/toolCallSummary.utils'
import { useI18n } from '@/i18n/core/I18nProvider'

import { BatchEditPreviewList } from './BatchEditPreviewList'
import { buildBatchEditModel, buildSummaryParts, getErrorMessage } from './batchEditRenderModel'
import { useBatchEditPreviews } from './useBatchEditPreviews'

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
      model.changedFiles !== null &&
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

    if (compact) {
      return (
        <CompactToolRow
          tone={tone}
          icon={block.isRunning ? <SpinnerGapIcon size={12} /> : <CodeIcon size={12} />}
          label={displayName}
          detail={errorMessage ?? summaryText}
          detailTitle={errorMessage ?? summaryText}
          count={getToolStatusLabel(block, locale)}
        />
      )
    }

    return (
      <ToolDisclosureCard
        className={styles.batchEditCard}
        statusTone={tone}
        statusIcon={
          block.isRunning ? (
            <SpinnerGapIcon size={13} className={styles.spinIcon} />
          ) : block.error || model.dryRun ? (
            <WarningCircleIcon size={13} weight="fill" />
          ) : undefined
        }
        leadingIcon={<CodeIcon size={12} className={styles.fileIcon} />}
        title={displayName}
        subtitle={
          errorMessage ? (
            <Paragraph spacing="none" className={styles.errorText} title={errorMessage}>
              {errorMessage}
            </Paragraph>
          ) : undefined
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
            isRunning={block.isRunning ?? false}
            t={t}
          />
        </Stack>
      </ToolDisclosureCard>
    )
  }
)

BatchEditToolRender.displayName = 'BatchEditToolRender'

// ---------------------------------------------------------------------------
// WorkspacePrepareEditRender — velaros_workspace_prepare_edit result display
// Shows the prepared transaction: file list, risk, changed lines, dry-run flag.
// ---------------------------------------------------------------------------

const WorkspacePrepareEditRender = memo(
  ({
    block,
    compact = false,
  }: {
    block: ToolCallBlock
    compact?: boolean
    formatPathForDisplay?: (path: string) => string
  }): React.ReactElement => {
    const { locale } = useI18n()
    const displayName = getToolDisplayName(block.toolName, locale)
    const result =
      block.result && typeof block.result === 'object'
        ? (block.result as Record<string, unknown>)
        : null
    const status = getToolStatusLabel(block, locale)

    const patches: Array<{ path?: string; changedLines?: number; risk?: string }> = Array.isArray(
      result?.patches
    )
      ? (result.patches as Array<Record<string, unknown>>).map((p) => ({
          path: typeof p.path === 'string' ? p.path : undefined,
          changedLines: typeof p.changedLines === 'number' ? p.changedLines : undefined,
          risk: typeof p.risk === 'string' ? p.risk : undefined,
        }))
      : []

    const changedFiles: string[] = Array.isArray(result?.changedFiles)
      ? (result.changedFiles as unknown[]).filter((f): f is string => typeof f === 'string')
      : patches.map((p) => p.path ?? '').filter((value) => !!value)

    const totalChangedLines =
      typeof result?.changedLines === 'number'
        ? result.changedLines
        : patches.reduce((sum, p) => sum + (p.changedLines ?? 0), 0)

    const risk = typeof result?.risk === 'string' ? result.risk : 'low'
    const isDryRun = result?.dryRun === true
    const transactionId = typeof result?.transactionId === 'string' ? result.transactionId : null
    const errorMessage = block.error ? String(block.error) : null

    const summaryText = errorMessage
      ? errorMessage
      : block.isRunning
        ? 'Preparing…'
        : changedFiles.length > 0
          ? `${changedFiles.length} file${changedFiles.length !== 1 ? 's' : ''} · ${totalChangedLines} line${totalChangedLines !== 1 ? 's' : ''} · ${risk} risk${isDryRun ? ' · dry run' : ''}`
          : status

    if (compact) {
      return (
        <CompactToolRow
          icon={<CodeIcon />}
          label={displayName}
          detail={summaryText}
          tone={errorMessage ? 'error' : undefined}
        />
      )
    }

    return (
      <ToolDisclosureCard
        leadingIcon={<CodeIcon />}
        title={displayName}
        meta={summaryText}
        statusTone={errorMessage ? 'error' : undefined}
        defaultOpen={!!errorMessage}
      >
        <Stack gap="xs">
          {transactionId ? (
            <Text tone="caption" className={styles.prepareFeedbackTx}>
              tx: {transactionId}
            </Text>
          ) : null}
          {changedFiles.length > 0 ? (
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
                    <Text className={styles.prepareFeedbackPath}>{path}</Text>
                    {patch?.changedLines !== undefined ? (
                      <Text tone="caption" className={styles.prepareFeedbackMeta}>
                        {patch.changedLines} lines · {patch.risk ?? 'low'}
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

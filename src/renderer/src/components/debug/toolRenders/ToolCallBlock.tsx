import React, { memo, Suspense } from 'react'
import { WrenchIcon, CheckCircleIcon, WarningCircleIcon } from '@phosphor-icons/react'
import type { ToolCallBlock as ToolCallBlockType } from '@shared/types'
import { CompactToolRow, Stack, ToolDisclosureCard } from '@/components/ui'
import { useI18n } from '@/i18n'
import {
  getToolActivitySummary,
  getToolDetailSummary,
  getToolDescription,
  getToolDisplayName,
  getToolEnglishName,
  getToolResultSummary,
  getToolStatusLabel,
} from '@/utils/tool/toolCallSummary.utils'
import { StyleUtils } from '@/utils/style/style.utils'
import { ToolRenderRegistry } from '@/utils/tool/ToolRenderRegistry'
import './command/CommandToolRender'
import './fileChange/BatchEditToolRender'
import './fileChange/FileChangeToolRender'
import './plan/PlanToolRender'
import './richOutput/RichOutputToolRender'
import './systemToolInstall/SystemToolInstallToolRender'
import './widget/WidgetToolRender'
import styles from '@/styles/components/debug/toolRenders/ToolCallBlock.module.css'

const cx = StyleUtils.bindCx(styles)

interface ToolCallBlockProps {
  block: ToolCallBlockType
  compact?: boolean
  sessionId?: string
  planUpdateIndex?: number
  formatPathForDisplay?: (path: string) => string
}

const MAX_TOOL_DISPLAY_CHARS = 8000

function formatPayload(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function truncateDisplay(text: string): string {
  if (text.length <= MAX_TOOL_DISPLAY_CHARS) {
    return text
  }

  return `${text.slice(0, MAX_TOOL_DISPLAY_CHARS)}\n\n... [${text.length}]`
}

function formatCompactText(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim()
}

/**
 * 默认通用工具渲染（JSON 转储）
 * 各工具可通过 ToolRenderRegistry.register() 注册专属渲染组件来覆盖此行为
 */
const DefaultToolRender = memo(
  ({ block, compact = false, formatPathForDisplay }: ToolCallBlockProps): React.ReactElement => {
    const { locale, t } = useI18n()
    const hasResult = !block.isRunning && block.result !== undefined
    const hasError = !block.isRunning && block.error !== undefined
    const tone = block.isRunning ? 'running' : hasError ? 'error' : 'success'
    const description = getToolDescription(block, locale, formatPathForDisplay)
    const detailSummary = getToolDetailSummary(block, formatPathForDisplay, locale)
    const statusLabel = getToolStatusLabel(block, locale)
    const displayName = getToolDisplayName(block.toolName, locale)
    const formattedArgs = truncateDisplay(formatPayload(block.args))
    const formattedResult = truncateDisplay(formatPayload(block.result))
    const formattedError = truncateDisplay(formatPayload(block.error))
    const compactDescription = block.isRunning
      ? (detailSummary ?? description)
      : [
          detailSummary,
          hasError ? formatCompactText(formattedError) : getToolResultSummary(block, locale),
        ]
          .filter(Boolean)
          .join(' · ') || description

    if (compact) {
      return (
        <CompactToolRow
          tone={tone === 'success' ? 'success' : tone}
          icon={<WrenchIcon size={12} />}
          label={displayName}
          detail={compactDescription}
          detailTitle={compactDescription}
          count={statusLabel}
        />
      )
    }

    return (
      <ToolDisclosureCard
        statusTone={tone}
        statusIcon={
          block.isRunning ? (
            <span className={styles.runningStatusDot} aria-hidden="true" />
          ) : hasError ? (
            <WarningCircleIcon size={13} weight="fill" />
          ) : (
            <CheckCircleIcon size={13} weight="fill" />
          )
        }
        leadingIcon={<WrenchIcon size={12} className={styles.toolIcon} />}
        title={displayName}
        meta={
          displayName === getToolEnglishName(block.toolName) ? undefined : (
            <code className={styles.toolName}>{block.toolName}</code>
          )
        }
        subtitle={description}
        defaultOpen={false}
      >
        <Stack className={styles.sections} gap="sm">
          {!Object.keys(block.args).isEmpty && (
            <Stack className={styles.section} gap="xs">
              <p className={styles.sectionLabel}>{t('debug.toolArgs')}</p>
              <pre className={styles.code}>{formattedArgs}</pre>
            </Stack>
          )}

          {hasResult && (
            <Stack className={styles.section} gap="xs">
              <p className={styles.sectionLabel}>{t('debug.toolResult')}</p>
              <pre className={styles.code}>{formattedResult}</pre>
            </Stack>
          )}

          {hasError && (
            <Stack className={styles.section} gap="xs">
              <p className={cx('sectionLabel', 'errorLabel')}>{t('debug.toolError')}</p>
              <pre className={cx('code', 'errorCode')}>{formattedError}</pre>
            </Stack>
          )}
        </Stack>
      </ToolDisclosureCard>
    )
  }
)
DefaultToolRender.displayName = 'DefaultToolRender'

// 注册默认 fallback
ToolRenderRegistry.setFallback(DefaultToolRender)

/**
 * ToolCallBlock — 工具调用渲染入口
 *
 * 优先使用 ToolRenderRegistry 中注册的专属组件，
 * 未注册时回退到 DefaultToolRender（通用 JSON 展示）
 */
export const ToolCallBlock = memo(
  ({
    block,
    compact = false,
    sessionId,
    planUpdateIndex,
    formatPathForDisplay,
  }: ToolCallBlockProps): React.ReactElement => {
    const CustomRender = ToolRenderRegistry.get(block.toolName)
    if (CustomRender && CustomRender !== DefaultToolRender) {
      return (
        <Suspense
          fallback={
            <DefaultToolRender
              block={block}
              compact={compact}
              sessionId={sessionId}
              formatPathForDisplay={formatPathForDisplay}
            />
          }
        >
          <CustomRender
            block={block}
            compact={compact}
            sessionId={sessionId}
            planUpdateIndex={planUpdateIndex}
            formatPathForDisplay={formatPathForDisplay}
          />
        </Suspense>
      )
    }
    return (
      <DefaultToolRender
        block={block}
        compact={compact}
        sessionId={sessionId}
        formatPathForDisplay={formatPathForDisplay}
      />
    )
  }
)

ToolCallBlock.displayName = 'ToolCallBlock'

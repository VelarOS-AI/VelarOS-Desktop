import React, { memo, Suspense } from 'react'
import {
  WrenchIcon,
  CheckCircleIcon,
  WarningCircleIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'
import type { ToolCallBlock as ToolCallBlockType } from '@shared/types'
import { Stack, ToolDisclosureCard } from '@/components/ui'
import { useI18n } from '@/i18n'
import {
  getToolActivitySummary,
  getToolDetailSummary,
  getToolDescription,
  getToolDisplayName,
  getToolEnglishName,
  getToolResultSummary,
} from '@/utils/toolCallSummary.utils'
import { StyleUtils } from '@/utils/style.utils'
import { ToolRenderRegistry } from '@/utils/ToolRenderRegistry'
import './command/CommandToolRender'
import './fileChange/FileChangeToolRender'
import styles from '@/styles/ToolCallBlock.module.css'

const cx = StyleUtils.bindCx(styles)

interface ToolCallBlockProps {
  block: ToolCallBlockType
  compact?: boolean
  sessionId?: string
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

/**
 * 默认通用工具渲染（JSON 转储）
 * 各工具可通过 ToolRenderRegistry.register() 注册专属渲染组件来覆盖此行为
 */
const DefaultToolRender = memo(
  ({ block, compact = false }: ToolCallBlockProps): React.ReactElement => {
    const { locale, t } = useI18n()
    const hasResult = !block.isRunning && block.result !== undefined
    const hasError = !block.isRunning && block.error !== undefined
    const tone = block.isRunning ? 'running' : hasError ? 'error' : 'success'
    const description = getToolDescription(block, locale)
    const detailSummary = getToolDetailSummary(block)
    const compactDescription = block.isRunning
      ? (detailSummary ?? description)
      : [detailSummary, getToolResultSummary(block, locale)].filter(Boolean).join(' · ')
    const displayName = getToolDisplayName(block.toolName, locale)
    const formattedArgs = truncateDisplay(formatPayload(block.args))
    const formattedResult = truncateDisplay(formatPayload(block.result))
    const formattedError = truncateDisplay(formatPayload(block.error))

    if (compact) {
      if (hasError) {
        const errorActivity = detailSummary

        return (
          <div className={cx('root', 'error', 'compactRoot', 'compactErrorRoot')}>
            <div className={styles.compactHeader}>
              <WrenchIcon size={12} className={styles.toolIcon} />
              <span className={styles.compactLabel}>{displayName}</span>
              {!!errorActivity && (
                <p className={styles.compactDescription} title={errorActivity}>
                  {errorActivity}
                </p>
              )}
            </div>
            <p className={styles.compactErrorText} title={formattedError}>
              {formattedError}
            </p>
          </div>
        )
      }

      return (
        <div className={cx('root', tone === 'success' ? 'done' : tone, 'compactRoot')}>
          <div className={styles.compactHeader}>
            <WrenchIcon size={12} className={styles.toolIcon} />
            <span className={styles.compactLabel}>{displayName}</span>
            {!!compactDescription && (
              <p className={styles.compactDescription} title={compactDescription}>
                {compactDescription}
              </p>
            )}
          </div>
        </div>
      )
    }

    return (
      <ToolDisclosureCard
        statusTone={tone}
        statusIcon={
          block.isRunning ? (
            <SpinnerGapIcon size={13} className={styles.spinIcon} />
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
  ({ block, compact = false, sessionId }: ToolCallBlockProps): React.ReactElement => {
    const CustomRender = ToolRenderRegistry.get(block.toolName)
    if (CustomRender && CustomRender !== DefaultToolRender) {
      return (
        <Suspense
          fallback={<DefaultToolRender block={block} compact={compact} sessionId={sessionId} />}
        >
          <CustomRender block={block} compact={compact} sessionId={sessionId} />
        </Suspense>
      )
    }
    return <DefaultToolRender block={block} compact={compact} sessionId={sessionId} />
  }
)

ToolCallBlock.displayName = 'ToolCallBlock'

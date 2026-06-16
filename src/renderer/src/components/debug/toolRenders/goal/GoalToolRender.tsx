import React, { memo } from 'react'
import { TargetIcon } from '@phosphor-icons/react'

import type { ToolCallBlock } from '@velaros/core/types'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { ToolDisclosureCard } from '@velaros/ui/product/layout/ToolDisclosureCard'

import { StyleUtils } from '@utils/style/style.utils'
import { getGoalToolBlockObjective, getGoalToolBlockStatus } from '@utils/tool/goalToolBlock.utils'
import { getToolDisplayName } from '@utils/tool/toolCallSummary.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/debug/toolRenders/plan/PlanToolRender.module.css'

type GoalToolTone = 'running' | 'success' | 'error'
type GoalToolRenderVariant = 'card' | 'plain'

const cx = StyleUtils.bindCx(styles)

function getGoalTone(block: ToolCallBlock, status: Nullable<string>): GoalToolTone {
  if (block.error || status === 'blocked') return 'error'
  if (status === 'complete') return 'success'
  return 'running'
}

function getGoalStatusLabel(status: Nullable<string>, locale: string): Nullable<string> {
  switch (status) {
    case 'active':
      return locale === 'zh-CN' ? '当前目标' : 'Active goal'
    case 'complete':
      return locale === 'zh-CN' ? '目标完成' : 'Goal complete'
    case 'blocked':
      return locale === 'zh-CN' ? '目标受阻' : 'Goal blocked'
    default:
      return null
  }
}

const GoalToolRender = memo(
  ({
    block,
    compact = false,
    variant = 'card',
  }: {
    block: ToolCallBlock
    compact?: boolean
    variant?: GoalToolRenderVariant
    sessionId?: string
    planUpdateIndex?: number
  }): React.ReactElement => {
    const { locale } = useI18n()
    const displayName = getToolDisplayName(block.toolName, locale)
    const status = getGoalToolBlockStatus(block)
    const tone = getGoalTone(block, status)
    const statusLabel = getGoalStatusLabel(status, locale)
    const objective = block.error ? null : getGoalToolBlockObjective(block)

    if (variant === 'plain')
      return (
        <section
          className={cx('plainRoot', tone, compact && 'plainRootCompact')}
          aria-label={displayName}
        >
          <div className={styles.plainHeader}>
            <span className={styles.plainIcon} aria-hidden="true">
              <TargetIcon size={14} weight="regular" />
            </span>
            <div className={styles.plainTitleGroup}>
              <div className={styles.plainTitleRow}>
                <Text className={styles.plainTitle}>{displayName}</Text>
                {objective ? (
                  <Text className={styles.currentHeaderSummary} title={objective}>
                    {objective}
                  </Text>
                ) : null}
                {statusLabel ? (
                  <Text className={styles.currentInlineDetail} title={statusLabel}>
                    {statusLabel}
                  </Text>
                ) : null}
              </div>
              {block.error ? (
                <Paragraph spacing="none" className={styles.errorText} title={block.error}>
                  {block.error}
                </Paragraph>
              ) : null}
            </div>
          </div>
        </section>
      )

    return (
      <ToolDisclosureCard
        className={cx('root', tone, compact && 'compactRoot')}
        statusTone={tone}
        defaultOpen={false}
        showCaret={false}
        leadingIcon={<TargetIcon size={12} className={styles.toolIcon} />}
        title={displayName}
        meta={
          statusLabel ? <Text className={styles.currentHeaderSummary}>{statusLabel}</Text> : null
        }
        subtitle={
          block.error ? (
            <Paragraph spacing="none" className={styles.errorText} title={block.error}>
              {block.error}
            </Paragraph>
          ) : objective ? (
            <Paragraph spacing="none" className={styles.currentDetail} title={objective}>
              {objective}
            </Paragraph>
          ) : null
        }
      >
        {null}
      </ToolDisclosureCard>
    )
  }
)

GoalToolRender.displayName = 'GoalToolRender'

export { GoalToolRender }

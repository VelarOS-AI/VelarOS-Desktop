import React, { useEffect, useRef, useState } from 'react'

import { CompactToolRow } from '@velaros/ui-velar'

import type { ToolCallBlock } from '@shared/types'
import type { RichCardCollapsibleTone } from '@components/debug/toolRenders/richOutput/RichCardCollapsibleShell.section'
import { RichCardCollapsibleShell } from '@components/debug/toolRenders/richOutput/RichCardCollapsibleShell.section'
import { useIntersectionObserver } from '@hooks/ui/useIntersectionObserver'
import { getToolStatusLabel } from '@utils/tool/toolCallSummary.utils'
import { useI18n } from '@/i18n/core/I18nProvider'

export interface RichToolOutputCardProps {
  icon: React.ReactNode
  title: string
  subtitle?: string
  badge?: string | null
  toolBlock?: ToolCallBlock
  tone?: RichCardCollapsibleTone
  compact?: boolean
  actions?: React.ReactNode
  children?: React.ReactNode
}

export function RichToolOutputCard({
  icon,
  title,
  subtitle,
  badge,
  toolBlock,
  tone = 'neutral',
  compact = false,
  actions,
  children,
}: RichToolOutputCardProps): React.ReactElement {
  const { locale, t } = useI18n()
  const statusLabel = toolBlock ? getToolStatusLabel(toolBlock, locale) : null
  const { ref: rootRef, isIntersecting } = useIntersectionObserver<HTMLDivElement>({
    rootMargin: '720px 0px',
  })
  const [isExpanded, setIsExpanded] = useState(false)
  const [bodyHeight, setBodyHeight] = useState(0)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const shouldShowBody = isExpanded && !!children
  const shouldRenderBody = shouldShowBody && isIntersecting

  useEffect(() => {
    if (!shouldRenderBody) {
      return undefined
    }

    const body = bodyRef.current
    if (!body) {
      return undefined
    }

    const updateBodyHeight = (): void => {
      setBodyHeight(body.offsetHeight)
    }

    updateBodyHeight()

    if (typeof window === 'undefined' || !window.ResizeObserver) {
      return undefined
    }

    const observer = new ResizeObserver(updateBodyHeight)
    observer.observe(body)

    return () => observer.disconnect()
  }, [children, shouldRenderBody])

  if (compact) {
    return (
      <CompactToolRow
        tone={tone}
        icon={icon}
        label={title}
        detail={subtitle}
        detailTitle={subtitle}
        count={statusLabel ?? badge}
      />
    )
  }

  return (
    <RichCardCollapsibleShell
      rootRef={rootRef}
      tone={tone}
      isExpanded={isExpanded}
      icon={icon}
      title={title}
      subtitle={subtitle}
      badge={badge}
      collapseAriaLabel={isExpanded ? t('chat.richCollapse') : t('chat.richExpand')}
      onToggleExpand={() => setIsExpanded((value) => !value)}
      actions={actions}
      shouldRenderBody={shouldRenderBody}
      shouldShowBody={shouldShowBody}
      bodyHeight={bodyHeight}
      bodyRef={bodyRef}
    >
      {children}
    </RichCardCollapsibleShell>
  )
}

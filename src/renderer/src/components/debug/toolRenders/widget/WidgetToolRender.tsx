import React, { memo, useMemo, useState } from 'react'
import { WarningCircleIcon } from '@phosphor-icons/react'
import { Streamdown } from 'streamdown'

import type { ToolCallBlock } from '@velaros/core/types'
import { Text } from '@velaros/ui/primitives/display/Text'
import { CollapsibleBlockFrame } from '@velaros/ui/primitives/layout/CollapsibleBlockFrame'
import { CopyButton } from '@velaros/ui/product/buttons/CopyButton'

import {
  buildStreamdownCodeFence,
  resolveStreamdownMarkdownMode,
  STREAMDOWN_MARKDOWN_CONTROLS,
  STREAMDOWN_MARKDOWN_LINK_SAFETY,
  STREAMDOWN_MARKDOWN_PLUGINS,
} from '@utils/markdown'
import { useI18n } from '@/i18n'

import { clampHeight, readNumber, readString, resolveWidgetTitle } from './widgetArgs.utils'
import { WidgetFrame } from './WidgetFrame'
import { buildWidgetHtml, getWidgetCodeLanguage } from './widgetHtmlDocument'
import { WidgetToolbarSection } from './WidgetToolbarSection'
import { DEFAULT_WIDGET_HEIGHT } from './widgetToolConstants'

import styles from '@/styles/components/debug/toolRenders/widget/WidgetToolRender.module.css'

const WidgetToolRender = memo(function WidgetToolRender({
  block,
}: {
  block: ToolCallBlock
  compact?: boolean
  sessionId?: string
}): React.ReactElement {
  const { locale, t } = useI18n()
  const [isExpanded, setIsExpanded] = useState(false)
  const [showCode, setShowCode] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const title = resolveWidgetTitle(block.args, locale, t('chat.widgetDefaultTitle'))
  const widgetCode = readString(block.args.widget_code)
  const initialHeight = clampHeight(readNumber(block.args.height) ?? DEFAULT_WIDGET_HEIGHT)
  const html = useMemo(() => (widgetCode ? buildWidgetHtml(widgetCode) : null), [widgetCode])
  const widgetCodeMarkdown = useMemo(
    () =>
      widgetCode
        ? buildStreamdownCodeFence({
            code: widgetCode,
            language: getWidgetCodeLanguage(widgetCode),
          })
        : '',
    [widgetCode]
  )
  const hasRenderableWidget = !!html && !!widgetCode && !block.error
  const headerMeta = optionalWhenLazy((!hasRenderableWidget && !block.error), () => t('chat.widgetLoading'))

  return (
    <CollapsibleBlockFrame
      className={styles.root}
      open={isExpanded}
      title={title}
      meta={headerMeta}
      titleTooltip={title}
      expandLabel={t('chat.widgetExpand')}
      collapseLabel={t('chat.widgetCollapse')}
      onOpenChange={setIsExpanded}
      actions={
        optionalWhen(hasRenderableWidget, ((
          <WidgetToolbarSection
            reloadLabel={t('chat.widgetReload')}
            showCode={showCode}
            showCodeLabel={t('chat.widgetShowCode')}
            hideCodeLabel={t('chat.widgetHideCode')}
            actionButtonClassName={styles.actionButton}
            onReload={() => {
              setIsExpanded(true)
              setShowCode(false)
              setReloadKey((value) => value + 1)
            }}
            onToggleCode={() => {
              setIsExpanded(true)
              setShowCode((value) => !value)
            }}
          />
        )))
      }
    >
      {block.error ? (
        <div className={styles.stateRoot}>
          <WarningCircleIcon size={14} weight="fill" />
          <Text>{block.error}</Text>
        </div>
      ) : !hasRenderableWidget ? (
        <div className={styles.stateRoot}>
          <span className={styles.runningDot} aria-hidden="true" />
          <Text>{t('chat.widgetLoading')}</Text>
        </div>
      ) : showCode ? (
        <div className={styles.codeSlot}>
          <CopyButton
            value={widgetCode}
            label={t('chat.codeBlockCopy')}
            copiedLabel={t('chat.codeBlockCopied')}
            className={styles.codeCopyButton}
          />
          <Streamdown
            mode={resolveStreamdownMarkdownMode({ isStreaming: false })}
            plugins={STREAMDOWN_MARKDOWN_PLUGINS}
            controls={{ ...STREAMDOWN_MARKDOWN_CONTROLS, code: false }}
            linkSafety={STREAMDOWN_MARKDOWN_LINK_SAFETY}
            className={styles.codeStreamdown}
          >
            {widgetCodeMarkdown}
          </Streamdown>
        </div>
      ) : (
        <div className={styles.frameShell}>
          <WidgetFrame
            html={html}
            initialHeight={initialHeight}
            reloadKey={reloadKey}
            title={title}
          />
        </div>
      )}
    </CollapsibleBlockFrame>
  )
})

export { WidgetToolRender }

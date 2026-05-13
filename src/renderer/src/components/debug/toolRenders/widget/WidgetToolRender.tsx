import React, { memo, useMemo, useState } from 'react'
import { WarningCircleIcon } from '@phosphor-icons/react'
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter'
import type { ToolCallBlock } from '@shared/types'
import { CollapsibleBlockFrame, Text } from '@velaros/ui-foundation'
import { CopyButton } from '@velaros/ui-velar'
import { useI18n } from '@/i18n'
import { ToolRenderRegistry } from '@utils/tool/ToolRenderRegistry'
import styles from '@/styles/components/debug/toolRenders/widget/WidgetToolRender.module.css'
import { WidgetFrame } from './WidgetFrame'
import { WidgetToolbarSection } from './WidgetToolbarSection'
import { clampHeight, readNumber, readString, resolveWidgetTitle } from './widgetArgs.utils'
import { buildWidgetHtml, getWidgetCodeLanguage } from './widgetHtmlDocument'
import { widgetCodePrismTheme } from './widgetPrismTheme'
import { DEFAULT_WIDGET_HEIGHT } from './widgetToolConstants'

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
  const hasRenderableWidget = !!html && !!widgetCode && !block.error
  const headerMeta = !hasRenderableWidget && !block.error ? t('chat.widgetLoading') : undefined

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
        hasRenderableWidget ? (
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
        ) : undefined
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
          <SyntaxHighlighter
            language={getWidgetCodeLanguage(widgetCode)}
            style={widgetCodePrismTheme}
            wrapLongLines={false}
            customStyle={{ margin: 0, padding: 0, background: 'transparent' }}
            codeTagProps={{ className: styles.codeBody }}
          >
            {widgetCode}
          </SyntaxHighlighter>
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

ToolRenderRegistry.register('show_widget', WidgetToolRender)

export { WidgetToolRender }

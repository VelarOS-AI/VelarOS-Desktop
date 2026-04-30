import React, { memo, useMemo, useState } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react'
import { CopyButton, FileTypeIcon } from '@/components/ui'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/MarkdownPlainTextBlock.module.css'

interface MarkdownPlainTextBlockProps extends React.ComponentPropsWithoutRef<'code'> {
  kind: 'path' | 'plain'
  value: string
  formatPathForDisplay?: (path: string) => string
}

const cx = StyleUtils.bindCx(styles)

export const MarkdownPlainTextBlock = memo(
  ({
    kind,
    value,
    formatPathForDisplay,
    className,
    children: _children,
    ...props
  }: MarkdownPlainTextBlockProps): React.ReactElement => {
    const { t } = useI18n()
    const [isExpanded, setIsExpanded] = useState(false)
    const copyLabel = kind === 'path' ? t('chat.pathBlockCopy') : t('chat.textBlockCopy')
    const displayValue =
      kind === 'path' && formatPathForDisplay ? formatPathForDisplay(value) : value
    const lineCount = useMemo(() => (value ? value.split('\n').length : 1), [value])

    if (kind === 'path') {
      return (
        <div className={cx('root', 'pathRoot')}>
          <div className={styles.pathContent}>
            <span className={styles.fileIcon} aria-hidden="true">
              <FileTypeIcon fileName={displayValue} size={16} weight="duotone" />
            </span>
            <span className={styles.pathText} title={displayValue}>
              {displayValue}
            </span>
          </div>
          <CopyButton
            value={displayValue}
            label={copyLabel}
            copiedLabel={t('chat.codeBlockCopied')}
            className={styles.pathCopyButton}
          />
        </div>
      )
    }

    return (
      <div className={cx('root', 'plainRoot', isExpanded ? 'expanded' : 'collapsed')}>
        <div className={styles.header}>
          <button
            type="button"
            className={styles.headerButton}
            aria-expanded={isExpanded}
            aria-label={isExpanded ? t('chat.textBlockCollapse') : t('chat.textBlockExpand')}
            onClick={() => setIsExpanded((current) => !current)}
          >
            <CaretRightIcon size={14} weight="bold" className={styles.caret} />
            <span className={styles.title}>{t('chat.codeBlockPlainText')}</span>
            <span className={styles.meta}>{t('chat.textBlockLines', { count: lineCount })}</span>
          </button>
        </div>
        {isExpanded ? (
          <div className={styles.plainTextShell}>
            <CopyButton
              value={value}
              label={copyLabel}
              copiedLabel={t('chat.codeBlockCopied')}
              className={styles.contentCopyButton}
            />
            <pre className={styles.plainText}>
              <code className={className} {...props}>
                {value}
              </code>
            </pre>
          </div>
        ) : null}
      </div>
    )
  }
)

MarkdownPlainTextBlock.displayName = 'MarkdownPlainTextBlock'

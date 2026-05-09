import { memo, type KeyboardEvent, type ReactElement } from 'react'
import { FolderOpenIcon, TerminalWindowIcon } from '@phosphor-icons/react'
import { FileTypeIcon } from '@/components/ui'
import type { ChatActionItem } from '@/utils/chat/chatActionItems.utils'
import { getFilePresentationKind } from '@/utils/workspace/fileTypePresentation.utils'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/chat/conversation/actions/MessageActionRow.module.css'

interface MessageActionRowProps {
  item: ChatActionItem
  displayTitle?: string
  onClick?: (item: ChatActionItem) => void
  onReveal?: (item: ChatActionItem) => void
  revealLabel?: string
}

const cx = StyleUtils.bindCx(styles)

function getActionFileName(item: ChatActionItem): string {
  return item.openPath ?? item.detail ?? item.title
}

function getActionIcon(item: ChatActionItem): ReactElement {
  return item.action === 'log' ? (
    <TerminalWindowIcon size={14} weight="duotone" />
  ) : (
    <FileTypeIcon fileName={getActionFileName(item)} size={14} weight="duotone" />
  )
}

function getFileKindClass(item: ChatActionItem): keyof typeof styles | null {
  if (item.action === 'log') {
    return null
  }

  switch (getFilePresentationKind({ fileName: getActionFileName(item) })) {
    case 'archive':
      return 'fileKindArchive'
    case 'audio':
      return 'fileKindAudio'
    case 'code':
      return 'fileKindCode'
    case 'csv':
      return 'fileKindCsv'
    case 'html':
      return 'fileKindHtml'
    case 'markdown':
      return 'fileKindMarkdown'
    case 'text':
      return 'fileKindText'
    case 'document':
      return 'fileKindDocument'
    case 'pdf':
      return 'fileKindPdf'
    case 'image':
      return 'fileKindImage'
    case 'presentation':
      return 'fileKindPresentation'
    case 'spreadsheet':
      return 'fileKindSpreadsheet'
    case 'video':
      return 'fileKindVideo'
    case 'generic':
    default:
      return 'fileKindGeneric'
  }
}

export const MessageActionRow = memo(
  ({
    item,
    displayTitle,
    onClick,
    onReveal,
    revealLabel = 'Open containing folder',
  }: MessageActionRowProps): ReactElement => {
    const clickable = !!item.openPath && !!onClick
    const revealable = !!item.openPath && !!onReveal
    const fileKindClass = getFileKindClass(item)
    const title = displayTitle?.trim() || item.title
    const handleClick = (): void => {
      if (clickable) {
        onClick?.(item)
      }
    }
    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
      if (!clickable || event.defaultPrevented) {
        return
      }

      if (event.key !== 'Enter' && event.key !== ' ') {
        return
      }

      event.preventDefault()
      onClick?.(item)
    }

    return (
      <div
        className={cx('root', clickable && 'clickable', item.action, fileKindClass)}
        role={clickable ? 'button' : undefined}
        tabIndex={clickable ? 0 : undefined}
        title={title}
        onClick={clickable ? handleClick : undefined}
        onKeyDown={handleKeyDown}
      >
        <span className={styles.iconWrap}>{getActionIcon(item)}</span>
        <span className={styles.content}>
          <span className={styles.title}>{title}</span>
        </span>
        {revealable && (
          <span className={styles.actionSlot}>
            <button
              type="button"
              className={styles.revealButton}
              aria-label={revealLabel}
              title={revealLabel}
              onClick={(event) => {
                event.stopPropagation()
                onReveal?.(item)
              }}
              onKeyDown={(event) => event.stopPropagation()}
            >
              <FolderOpenIcon size={14} weight="duotone" />
            </button>
          </span>
        )}
      </div>
    )
  }
)

MessageActionRow.displayName = 'MessageActionRow'

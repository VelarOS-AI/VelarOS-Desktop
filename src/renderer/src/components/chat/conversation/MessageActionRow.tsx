import React, { memo } from 'react'
import {
  ArrowSquareOutIcon,
  ArrowsLeftRightIcon,
  FileIcon,
  FilePlusIcon,
  MapPinIcon,
  PencilSimpleIcon,
  TerminalWindowIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import type { ChatActionItem } from '@/utils/chatActionItems.utils'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/MessageActionRow.module.css'

interface MessageActionRowProps {
  item: ChatActionItem
  onClick?: (item: ChatActionItem) => void
}

const cx = StyleUtils.bindCx(styles)

function getActionIcon(action: ChatActionItem['action']): React.ReactElement {
  switch (action) {
    case 'created':
      return <FilePlusIcon size={14} weight="duotone" />
    case 'written':
    case 'modified':
      return <PencilSimpleIcon size={14} weight="duotone" />
    case 'deleted':
      return <TrashIcon size={14} weight="duotone" />
    case 'moved':
      return <ArrowsLeftRightIcon size={14} weight="duotone" />
    case 'opened':
      return <ArrowSquareOutIcon size={14} weight="duotone" />
    case 'revealed':
      return <MapPinIcon size={14} weight="duotone" />
    case 'log':
      return <TerminalWindowIcon size={14} weight="duotone" />
    case 'file':
    default:
      return <FileIcon size={14} weight="duotone" />
  }
}

export const MessageActionRow = memo(({
  item,
  onClick,
}: MessageActionRowProps): React.ReactElement => {
  const clickable = !!item.openPath && !!onClick
  const Comp = clickable ? 'button' : 'div'

  return (
    <Comp
      {...(clickable ? { type: 'button' as const } : {})}
      className={cx('root', clickable && 'clickable', item.action)}
      title={item.detail ?? item.title}
      onClick={clickable ? () => onClick?.(item) : undefined}
    >
      <span className={styles.iconWrap}>
        {getActionIcon(item.action)}
      </span>
      <span className={styles.content}>
        <span className={styles.title}>{item.title}</span>
        {!!item.detail && (
          <span className={styles.detail}>{item.detail}</span>
        )}
      </span>
    </Comp>
  )
})

MessageActionRow.displayName = 'MessageActionRow'

import { type ReactElement } from 'react'

import { VelarSailMark } from '@components/brand'

import styles from '@/styles/features/chat/ChatEmptyPlaceholder.module.css'

/** 无任何会话时右侧的占位页：只在正中放一艘帆船品牌标识，别无其它。 */
export function ChatEmptyPlaceholder(): ReactElement {
  return (
    <div className={styles.root}>
      <VelarSailMark size="splash" motion="steady" />
    </div>
  )
}

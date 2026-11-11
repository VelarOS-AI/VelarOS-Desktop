// 默认头像使用人员姓名，保持轻量且可离线显示。
import type { ReactElement } from 'react'

import styles from '@/styles/features/people/PersonAvatar.module.css'

export function PersonAvatar({ name }: { name: string }): ReactElement {
  return (
    <span className={styles.avatar} aria-hidden="true">
      {name.trim().slice(0, 2)}
    </span>
  )
}

/** 独立不透明源。视图只获得包内地址，宿主不向 frame 暴露 Electron 或消息分派器。 */
import type { ReactElement } from 'react'

import styles from '@/styles/features/FeatureView.module.css'

export function FeatureView({ src, label }: { src: string; label: string }): ReactElement {
  return (
    <iframe
      key={src}
      className={styles.frame}
      src={src}
      title={label}
      referrerPolicy="no-referrer"
      sandbox="allow-scripts"
    />
  )
}

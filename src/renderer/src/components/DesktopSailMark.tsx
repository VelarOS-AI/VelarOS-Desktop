// 直接引用桌面图标的透明视图，避免应用内和安装包分别维护帆船路径。
import type { ReactElement } from 'react'

import styles from '@/styles/components/DesktopSailMark.module.css'

type DesktopSailMarkProps = {
  variant: 'startup' | 'sidebar' | 'running'
}

export function DesktopSailMark({ variant }: DesktopSailMarkProps): ReactElement {
  // 在页面上选择静态视图，避免外部 SVG 自己的媒体查询漏掉系统的减少动态效果偏好。
  const stillView = variant === 'startup' ? 'startup-still' : 'sidebar'
  return (
    <picture className={styles[variant]} aria-hidden="true">
      <source media="(prefers-reduced-motion: reduce)" srcSet={`./velaros-icon.svg#${stillView}`} />
      <img src={`./velaros-icon.svg#${variant}`} alt="" draggable={false} />
    </picture>
  )
}

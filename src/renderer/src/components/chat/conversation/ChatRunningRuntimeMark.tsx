import { type ReactElement } from 'react'

import { VelarSailMark } from '@velaros-ai/ui/conversation'

import styles from '@/styles/components/chat/conversation/ChatRunningRuntimeMark.module.css'

/**
 * 运行中那一行（「思考中 · N 轮 · N 秒」）行首的执行体标记——组件库 `runningRuntimeMark`
 * 替换槽的宿主实现：船体轻微起伏、帆面持续鼓动的帆标。
 *
 * 帆标外面那两层 `<span>` 不是装饰：它们把 28px 的品牌尺寸与写死的品牌墨色降到这一行的尺度。
 * 动效直接使用品牌件的 steady 状态，避免宿主按 SVG 路径猜结构后把动画挂空。
 */
export function ChatRunningRuntimeMark(): ReactElement {
  return (
    <span className={styles.sailMark}>
      <span className={styles.sailMarkScale}>
        <VelarSailMark decorative motion="steady" showWindLines={false} size="tiny" />
      </span>
    </span>
  )
}

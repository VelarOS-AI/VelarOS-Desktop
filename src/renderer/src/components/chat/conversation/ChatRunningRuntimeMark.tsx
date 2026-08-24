import { type ReactElement } from 'react'
import { useSessionEngineBinding } from '@mods/agent-engines/renderer/hooks/useSessionEngineBinding'

import { AgentEngineBrandIcon, hasAgentEngineBrandIcon, VelarSailMark } from '@components/brand'

import styles from './ChatRunningRuntimeMark.module.css'

/**
 * 运行中那一行（「思考中 · N 轮 · N 秒」）行首的**执行体标记**——组件库
 * `runningRuntimeMark` 替换槽的宿主实现。
 *
 * 画的是**谁在跑**，所以身份读绑定的唯一权威源 {@link useSessionEngineBinding}（分组注册表），
 * 不看运行态、不从会话字段猜：
 *  - 绑了认得出的外部引擎 → 那家自己的品牌标（与侧边栏/顶栏同一份图形，用户不必读文字辨会话归谁）；
 *  - 没绑（Velar 自己跑）→ 帆面持续轻摆、船体不跳动也不闪烁的帆标；
 *  - 绑了但没有图形 → 回 `null`，组件库回落官方旋转指示器。**不在这里编一个 logo**：
 *    「不知道是谁」画成另一家的标是假断言，转圈对谁都成立。
 *
 * 帆标外面那两层 `<span>` 不是装饰：它们把 28px 的品牌尺寸与写死的品牌墨色降到这一行的尺度，
 * 同时在这个小尺寸挂载点锁住船体位置与不透明度，只保留帆面形变。判据见同名 CSS，组件库的品牌默认值一字不动。
 */
export function ChatRunningRuntimeMark({
  sessionId,
}: {
  sessionId: string
}): Nullable<ReactElement> {
  const engineBinding = useSessionEngineBinding(sessionId)

  if (engineBinding) {
    if (!hasAgentEngineBrandIcon(engineBinding.engineId)) return null
    return (
      <span className={styles.engineMark}>
        <AgentEngineBrandIcon engineId={engineBinding.engineId} size={14} />
      </span>
    )
  }

  return (
    <span className={styles.sailMark}>
      <span className={styles.sailMarkScale}>
        <VelarSailMark
          className={styles.animatedSailMark}
          decorative
          motion="still"
          showWindLines={false}
          size="tiny"
        />
      </span>
    </span>
  )
}

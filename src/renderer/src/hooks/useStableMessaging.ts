import { useLatest } from 'ahooks'

import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n/core/I18nContext'
import { type MessageKey } from '@/i18n/messages/index'

/** 返回本地化上下文和最新翻译引用，供异步回调使用，避免重复调用本地化钩子。 */
export function useStableTranslate() {
  const i18n = useI18n()
  const tLatest = useLatest(i18n.t)
  return { ...i18n, tLatest }
}

/** 完整本地化上下文加稳定全局消息引用，适合等待之后或进程通信回调使用。 */
export function useStableGlobalMessageTranslate() {
  const i18n = useI18n()
  const message = useGlobalMessage()
  const messageLatest = useLatest(message)
  const tLatest = useLatest(i18n.t)
  return { ...i18n, messageLatest, tLatest }
}

/**
 * 当翻译函数由父级或调用方传入时，使用这里生成稳定的消息与翻译引用。
 */
export function useStableGlobalMessageWithProvidedT(
  t: (key: MessageKey, params?: Record<string, string | number>) => string
) {
  const message = useGlobalMessage()
  const messageLatest = useLatest(message)
  const tLatest = useLatest(t)
  return { messageLatest, tLatest }
}

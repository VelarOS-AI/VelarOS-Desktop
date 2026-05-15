import { useLatest } from '@hooks/ahooks'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n/core/I18nProvider'
import type { MessageKey } from '@/i18n/messages'

/** `t`/`locale`/… plus `tLatest` for async callbacks without calling `useI18n()` twice. */
export function useStableTranslate() {
  const i18n = useI18n()
  const tLatest = useLatest(i18n.t)
  return { ...i18n, tLatest }
}

/** Full i18n context + stable refs for global toast API (post-`await` / IPC safe). */
export function useStableGlobalMessageTranslate() {
  const i18n = useI18n()
  const message = useGlobalMessage()
  const messageLatest = useLatest(message)
  const tLatest = useLatest(i18n.t)
  return { ...i18n, messageLatest, tLatest }
}

/**
 * When `t` is threaded in from a parent/caller (e.g. settings hooks that take `t` as an argument),
 * use this for the same `messageLatest` + `tLatest` pair as `useStableGlobalMessageTranslate`.
 */
export function useStableGlobalMessageWithProvidedT(
  t: (key: MessageKey, params?: Record<string, string | number>) => string
) {
  const message = useGlobalMessage()
  const messageLatest = useLatest(message)
  const tLatest = useLatest(t)
  return { messageLatest, tLatest }
}

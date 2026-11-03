import type { AppLocale } from '@velaros/ipc/protocol'

import { isString } from '@velaros-ai/velaros/core'

import { readUserFacingErrorMessage } from '@shared/UserFacingError'

import type { MessageKey } from '../messages'

import { interpolate, readMessageOrNull } from './i18n.shared'

/**
 * 把跨进程回来的错误翻成用户可见文案。
 *
 * 主进程按 `userFacingError(...)` 挂了 i18n key 的错误在这里被翻译；没挂 key（或 key 在
 * 目录里查不到——比如渲染层版本旧于主进程）时**照旧回落 `error.message`**，
 * 所以这条通道对存量错误零风险：只可能变好，不会变差。
 *
 * `key` 从 IPC 来，运行时是任意字符串，类型上无法证明它属于 `MessageKey` 闭集，
 * 因此在这里断言后交给 `readMessageOrNull` 做真正的运行时判定（miss 回 null）。
 */
export function translateAppErrorMessage(
  locale: AppLocale,
  error: { readonly message?: string; readonly context?: Record<string, unknown> } | unknown
): string {
  const fallback = readFallbackMessage(error)
  const userMessage = readUserFacingErrorMessage(error)
  if (!userMessage) return fallback

  const template = readMessageOrNull(locale, userMessage.key as MessageKey)

  return template ? interpolate(template, userMessage.params) : fallback
}

function readFallbackMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  const message = (error as Nullable<{ message?: unknown }>)?.message

  return isString(message) ? message : ''
}

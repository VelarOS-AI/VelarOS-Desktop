import type { AppLocale } from '@velaros/core/types'

import type { ConversationMessageKey, ConversationTranslateParams } from './ConversationLocalizationProvider'

/**
 * 纯函数侧的翻译注入点（与 React 侧 `useConversationI18n` 同源）。
 *
 * conversation-ui 的纯 util（`toolCallSummary` / `toolPresentation` 等）不在 React 树内，拿不到
 * `useConversationI18n`，因此走这个 module-level 注入面。宿主在启动时用同一个底层 `translateMessage`
 * （desktop `@/i18n`）注入：React 侧 Provider 的 `t` 与这里的 `conversationTranslate` 因此指向同一
 * 数据源。未注入即调用会**抛可读错误**，绝不静默返回空串。
 */
export interface ConversationTranslator {
  /** 翻译并插值；miss 时回落到 key 本身（镜像 desktop `translateMessage` 语义）。 */
  translate: (
    locale: AppLocale,
    key: ConversationMessageKey,
    params?: ConversationTranslateParams
  ) => string
  /**
   * 原样查目录：命中返回文案，**真正 miss 返回 `null`**（供带兜底的 util 用，如工具名回落
   * humanize）；key 调试模式返回 key 路径本身。
   */
  lookupMessage: (locale: AppLocale, key: ConversationMessageKey) => Nullable<string>
}

let injectedTranslator: Nullable<ConversationTranslator> = null

/** 宿主启动时注入一次；重复调用以最后一次为准（HMR 友好）。 */
export function configureConversationTranslator(translator: ConversationTranslator): void {
  injectedTranslator = translator
}

function requireTranslator(): ConversationTranslator {
  if (!injectedTranslator) {
    throw new Error(
      'conversation-ui: 翻译器未注入——请在渲染会话 UI 前于宿主启动处调用 configureConversationTranslator()。'
    )
  }
  return injectedTranslator
}

export function conversationTranslate(
  locale: AppLocale,
  key: ConversationMessageKey,
  params?: ConversationTranslateParams
): string {
  return requireTranslator().translate(locale, key, params)
}

export function conversationLookupMessage(
  locale: AppLocale,
  key: ConversationMessageKey
): Nullable<string> {
  return requireTranslator().lookupMessage(locale, key)
}

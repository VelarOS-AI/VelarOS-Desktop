/**
 * 转交建议卡的**解析端口**：坞位渲染件 → `useChatHandoffSuggestion` 的定向回传通道。
 *
 * ## 为什么不是 `window` CustomEvent
 * 上一版走 `window.dispatchEvent(new CustomEvent('velaros:handoff-suggestion-resolve'))`，
 * 并且在坞位 slot 里用 `content.itemId.startsWith('handoff-suggestion:')` 嗅探身份。两处都是旁路：
 *  - 身份走字符串前缀 ⇒ 任何一张 id 以该前缀开头的卡都能冒充转交卡触发"建新会话"；
 *  - 回传走全局事件 ⇒ 谁都能派发，`window` 上还会越挂越多 `velaros:*-resolve`。
 *
 * 现在身份走会话卡自己的 `kind: 'handoff-suggestion'`（声明式，闭集），回传走本端口
 * （模块级、单注册者，与 `renderErrorSelfHealPort` 同式）。没有注册者时是 no-op：
 * 卡还没接线就点它，最坏是"没反应"，而不是替用户建一个新会话。
 */
export interface HandoffSuggestionResolveRequest {
  sessionId: string
  cardId: string
  approved: boolean
}

type HandoffSuggestionResolver = (request: HandoffSuggestionResolveRequest) => void

let resolver: Nullable<HandoffSuggestionResolver> = null

export const handoffSuggestionResolvePort = {
  /** 注册解析者（`useChatHandoffSuggestion` 挂载时）；返回注销函数。 */
  register(next: HandoffSuggestionResolver): () => void {
    resolver = next
    return () => {
      if (resolver === next) resolver = null
    }
  },
  resolve(request: HandoffSuggestionResolveRequest): void {
    resolver?.(request)
  },
}

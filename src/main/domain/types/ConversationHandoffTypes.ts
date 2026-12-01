/** 执行上下文只引用产品可见资料，不引用其他人员的内部记录。 */
export interface ArchivedConversationHandoff {
  readonly path: string
  readonly summary: string
}

export type ConversationHandoff =
  | ArchivedConversationHandoff
  | { readonly prefixEnd: number; readonly summary: string }

export interface ConversationForkHistoryPage {
  readonly messages: ReadonlyArray<{ role: string; text: string }>
  readonly beforeIndex: Nullable<number>
}

interface HandoffFile {
  readonly name: string
  readonly path: string
  readonly mediaType: string
}

export interface HandoffAsset {
  readonly name: string
  readonly mediaType: string
  readonly data: string
  readonly encoding: 'base64' | 'utf8'
}

export interface HandoffMessage {
  readonly id: string
  readonly role: string
  readonly text: string
  readonly files: readonly HandoffFile[]
}

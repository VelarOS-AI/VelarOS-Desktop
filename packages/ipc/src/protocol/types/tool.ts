export type ToolSurfaceProfileId = string

/** Opaque category id registered by a capability package. */
export type ToolCategoryId = string

/**
 * Opaque runtime scope identifier.
 *
 * Core deliberately does not define product scopes. Capability packages register
 * their own scope ids and policies at the composition root.
 */
export type CapabilityScopeId = string

export interface CapabilityAutoApprovalNotice {
  id: string
  categories: ToolCategoryId[]
  promptFeatures: string[]
  reason: string
  message: string
  approvedAt: number
}

export interface CapabilityAutoApprovalNoticeBlock {
  type: 'capability-auto-approval'
  notice: CapabilityAutoApprovalNotice
}

export type UserActionCardTone = 'info' | 'warning' | 'success' | 'danger'
export type UserActionCardIcon = string
export type UserActionCardActionIcon = string

export interface UserActionCardTextInput {
  placeholder?: string
  required?: boolean
  maxLength?: number
}

export type UserActionFormFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'checkboxes'

export type UserActionFormValue = string | number | boolean | string[]

export interface UserActionFormOption {
  value: string
  label: string
  description?: string
  /** 模型推荐项：渲染时显示"推荐"标记，帮用户在拿不准时有个默认倾向。 */
  recommended?: boolean
}

export interface UserActionFormField {
  id: string
  type: UserActionFormFieldType
  label: string
  required?: boolean
  placeholder?: string
  help?: string
  options?: UserActionFormOption[]
  min?: number
  max?: number
  step?: number
  maxLength?: number
  defaultValue?: UserActionFormValue
}

export interface UserActionForm {
  layout?: 'stack' | 'grid'
  submitLabel?: string
  cancelLabel?: string
  fields: UserActionFormField[]
  /**
   * 展示形态。'wizard' 表示把 fields 按问题分页，用左右切换的轮播逐题作答、全部填完后统一提交。
   * 仅 ask_user 提问卡使用；省略时按普通表单一次性平铺渲染。
   */
  presentation?: 'wizard'
}

export interface UserActionCardAcknowledgeAction {
  kind: 'acknowledge'
  label: string
  completedLabel?: string
  icon?: UserActionCardActionIcon
  completedDescription?: string
  disableAfterClick?: boolean
}

export interface UserActionCardRejectAction {
  kind: 'reject'
  label: string
  completedLabel?: string
  icon?: UserActionCardActionIcon
  completedDescription?: string
  disableAfterClick?: boolean
  input?: UserActionCardTextInput
}

export interface UserActionCardSubmitInputAction {
  kind: 'submit_input'
  label: string
  completedLabel?: string
  icon?: UserActionCardActionIcon
  completedDescription?: string
  disableAfterClick?: boolean
  input: UserActionCardTextInput
}

export interface UserActionCardSubmitFormAction {
  kind: 'submit_form'
  label: string
  completedLabel?: string
  icon?: UserActionCardActionIcon
  completedDescription?: string
  disableAfterClick?: boolean
}

export type UserActionCardAction =
  | UserActionCardAcknowledgeAction
  | UserActionCardRejectAction
  | UserActionCardSubmitInputAction
  | UserActionCardSubmitFormAction

export interface UserActionCardResult {
  cardId: string
  actionKind: UserActionCardAction['kind'] | 'timeout' | 'skip'
  approved: boolean
  message?: string
  values?: Record<string, UserActionFormValue>
  timedOut?: boolean
}

export interface UserActionCard {
  id: string
  title: string
  description: string
  tone: UserActionCardTone
  icon: UserActionCardIcon
  blocking: boolean
  actions: UserActionCardAction[]
  /** 卡片关联的可查看文件；方案评审等宿主流程用它打开 Markdown 产物。 */
  artifact?: {
    path: string
    label?: string
  }
  form?: UserActionForm
  timeoutMs?: number
  createdAt: number
}

/**
 * 卡片结算记录：一张卡「是否已作答」的**唯一权威**，随会话存档落盘在对应 block 上。
 *
 * 渲染层不得再自持第二份「已消费」状态（localStorage / 组件 useState）：那些都不跟着存档走，
 * 换台机器或清一次渲染层本地存储就让历史卡整片复活成可点状态，审批也留不下痕。
 */
export interface ConversationCardResolution {
  actionKind: UserActionCardAction['kind'] | 'timeout' | 'skip'
  approved: boolean
  message?: string
  values?: Record<string, UserActionFormValue>
  timedOut?: boolean
  settledAt: number
}

export interface UserActionCardBlock {
  type: 'user-action-card'
  card: UserActionCard
  /** 结算记录（单源）：有值即「已作答」，渲染层只读它。 */
  resolution?: ConversationCardResolution
}

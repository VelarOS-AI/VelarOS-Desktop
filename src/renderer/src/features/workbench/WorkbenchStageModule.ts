// 内部资源模块只贡献舞台内容，执行身份、权限与租约仍归既有运行所有者。
import type { ReactNode } from 'react'

export interface WorkbenchStageModule {
  readonly id: string
  readonly label: string
  readonly active: boolean
  readonly content: ReactNode
}

import type { FeatureSummary } from '@velaros-ai/capabilities/features/contracts'

/** Feature 是用户安装、管理和选择的能力单元；Skill 与代码模块是内部贡献。 */
export type {
  FeatureDefinition,
  FeatureSelection,
} from '@velaros-ai/capabilities/features/contracts'
export type DesktopFeature = FeatureSummary

/** 本机路径可指向 Markdown、ZIP/.skill 包或既有 Skill/Feature 目录。 */
export interface FeatureInstallRequest {
  requestId: string
  path?: string
  codexDirectory?: string
  distributionId?: string
  allowDependencyScripts?: boolean
}

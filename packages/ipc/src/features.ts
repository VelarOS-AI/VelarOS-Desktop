import type { FeatureSummary } from '@velaros-ai/capabilities/features/contracts'

/** Feature 是用户安装、管理和选择的能力单元；Skill 与代码模块是内部贡献。 */
export type {
  FeatureDefinition,
  FeatureSelection,
} from '@velaros-ai/capabilities/features/contracts'
export type DesktopFeature = FeatureSummary

/** 仅卸载撤回已有手选；安装和升级只公布新代次，不改写历史选择。 */
export type FeatureCatalogChange =
  | { kind: 'installed'; id: string; generation: string }
  | { kind: 'removed'; id: string }

/** 本机路径可指向 Markdown、ZIP/.skill 包或既有 Skill/Feature 目录。 */
export interface FeatureInstallRequest {
  requestId: string
  path?: string
  codexDirectory?: string
  distributionId?: string
  allowDependencyScripts?: boolean
}

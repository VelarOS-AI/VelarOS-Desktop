import type {
  FeatureCategory,
  FeatureContributions,
  FeatureDependency,
  LocalizedFeatureText,
} from './vendor/feature-contract/manifest-v2.mjs'
import type {
  FeatureSummary,
  FeatureDefinition as RuntimeDefinition,
} from '@velaros-ai/capabilities/features/contracts'

/** Feature 是用户安装、管理和选择的能力单元；Skill 与代码模块是内部贡献。 */
export type { FeatureSelection } from '@velaros-ai/capabilities/features/contracts'
export type { FeatureCategory }
export type FeatureDefinition = RuntimeDefinition &
  LocalizedFeatureText & { readonly category?: FeatureCategory }
export interface DesktopFeatureCatalog {
  readonly environment?: readonly { tool: string; available: boolean }[]
  readonly profile: 'lite' | 'pro'
  readonly features: readonly DesktopFeature[]
}

export interface DesktopFeature extends FeatureSummary, LocalizedFeatureText {
  readonly category?: FeatureCategory
  readonly fileSkill?: boolean
  /** 仅设置页展示本机命令是否可找到，不授予调用或下载权限。 */
  readonly localTool?: { readonly available: boolean; readonly url: string }
  /** 缺席表示沿用 v1 Skill 自身的会话加载规则。 */
  readonly enabled?: boolean
  readonly delivery?: 'builtin' | 'external'
  readonly contributes?: FeatureContributions
  readonly featureDependencies?: readonly FeatureDependency[]
}

/** 实体包绑定安装代次；没有安装记录的内置开关以 null 导出宿主引用。 */
export type FeatureExportSelection = Pick<DesktopFeature, 'id' | 'generation'>

/** 仅卸载撤回已有手选；安装和升级只公布新代次，不改写历史选择。 */
export type FeatureCatalogChange =
  | { kind: 'installed'; id: string; generation: string }
  | { kind: 'removed'; id: string }
  | { kind: 'activation'; id: string; enabled: boolean }

export interface DesktopFeatureInstallProgress {
  readonly featureId: string
  readonly requestId?: string
  readonly phase: 'downloading' | 'paused' | 'verifying' | 'installing' | 'completed' | 'failed'
  readonly receivedBytes: number
  readonly totalBytes?: number
}

/** 本机路径可指向 Markdown、ZIP/.skill 包或既有 Skill/Feature 目录。 */
export interface FeatureInstallRequest {
  requestId: string
  path?: string
  codexDirectory?: string
  /** 内置工具卡片标识，命令和发行来源由主进程决定。 */
  localToolId?: string
  distributionId?: string
  /** 点击更新时卡片展示的目标版本。 */
  updateVersion?: string
  allowDependencyScripts?: boolean
}

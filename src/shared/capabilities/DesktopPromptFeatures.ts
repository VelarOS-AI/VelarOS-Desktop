import type { ChatPromptFeatureId } from '@velaros/ipc/protocol'
import { normalizePromptFeatures as normalizeOpaquePromptFeatures } from '@velaros/ipc/protocol'

import { WorkspaceSpaceKind as Scope, type WorkspaceSpaceKind } from './DesktopCapabilityScopes'

interface DesktopPromptFeatureDefinition {
  id: ChatPromptFeatureId
  /** 宿主常驻协议，只参与运行时装配，不进入用户可选的插件能力面。 */
  builtIn?: boolean
  plugin?: boolean
  allowedScopes?: readonly WorkspaceSpaceKind[]
}

const SystemOnly = [Scope.System] as const
const BuiltInWidgetScopes = [Scope.System, Scope.Project, Scope.Browser] as const

/**
 * Desktop 产品提示能力目录（**只含能力**）。
 *
 * Kernel 只接收不透明 feature id；具体标签、类别映射和空间限制由 Desktop
 * 与能力包在组装层共同定义。
 *
 * 2026-08-06 拆轴：`plan` 从本目录移出——它是执行模式不是能力，轴在
 * `ExecutionModeId`（`@velaros/ipc/protocol`）。因此本目录的归一
 * （{@link normalizeDesktopPromptFeatures}「剥除未登记 id」）会顺手把存量会话里
 * 粘着的 `plan` 从能力轴剥掉——模式那一半已由 `resolveStoredChatSessionFields` 折进模式轴，
 * 两条路径合起来即完成存量迁移。
 */
const DesktopPromptFeatureDefinitions: readonly DesktopPromptFeatureDefinition[] = [
  { id: 'widget', builtIn: true, allowedScopes: BuiltInWidgetScopes },
  { id: 'html-artifact', builtIn: true, allowedScopes: SystemOnly },
  // 「AI 操控编辑器」仍在开发中（输入区开关硬关着），但 id 已经在会话投影两处白名单里流转；
  // 归一改成「按目录剥除未登记 id」后，不登记它等于把开发中的开关静默剥掉。
  { id: 'workbench-editor' },
]

const DesktopPromptFeatureById = new Map(
  DesktopPromptFeatureDefinitions.map((definition) => [definition.id, definition])
)

export const DesktopPluginPromptFeatures = DesktopPromptFeatureDefinitions.filter(
  (definition) => definition.plugin
).map((definition) => definition.id)

/**
 * Desktop prompt feature 单源：目录成员去重后与按工作区常驻的内置协议合并。
 * Widget 覆盖系统、项目和浏览器工作区；HTML Live Preview 覆盖系统工作区。
 * 会话创建、持久化回读和能力回调统一经过此处。
 */
const BuiltInDesktopPromptFeatures = DesktopPromptFeatureDefinitions.filter(
  (definition) => definition.builtIn
).map((definition) => definition.id)

export function normalizeDesktopPromptFeatures(
  features: readonly ChatPromptFeatureId[] = []
): ChatPromptFeatureId[] {
  return normalizeOpaquePromptFeatures([...features, ...BuiltInDesktopPromptFeatures]).filter(
    (feature) => DesktopPromptFeatureById.has(feature)
  )
}

export function shouldDescribeDesktopPromptFeatureAsSelected(
  feature: ChatPromptFeatureId
): boolean {
  return !DesktopPromptFeatureById.get(feature)?.builtIn
}

export function filterDesktopPromptFeaturesForScope(
  features: readonly ChatPromptFeatureId[],
  scope: WorkspaceSpaceKind
): ChatPromptFeatureId[] {
  return normalizeDesktopPromptFeatures(features).filter((feature) => {
    const allowedScopes = DesktopPromptFeatureById.get(feature)?.allowedScopes
    return !allowedScopes || allowedScopes.includes(scope)
  })
}

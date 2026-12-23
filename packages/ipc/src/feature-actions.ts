import type { DesktopFeature } from './features'
import {
  featureManifestSdk,
  type FeatureActionSlot,
  type FeatureActionContribution,
} from './vendor/feature-contract/manifest-v2.mjs'

/** IPC 与隔离执行使用相同的 UTF-16 文本长度上限。 */
export const FeatureActionTextLimit = 65_536

/** 用户在当前会话触发的某个安装代次的声明式动作。操作名、文件和授权由主进程解析。 */
export interface FeatureActionInvocation {
  readonly id: string
  readonly generation: string
  readonly actionId: string
  readonly sessionId: string
  readonly slot: FeatureActionSlot
  readonly text: string
}

/** inline 内容是供 React 按文本展示的 JSON 标量。 */
export type FeatureActionReceipt =
  | { readonly kind: 'none' }
  | { readonly kind: 'inline'; readonly value: Nullable<string | number | boolean> }

/** 菜单和主进程使用同一份宿主上下文。跨 Feature 的 when 和调用都要求依赖版本满足清单。 */
export function featureActionProvider(
  owner: DesktopFeature,
  action: FeatureActionContribution,
  features: readonly DesktopFeature[],
  projectBound: boolean
): Nullable<DesktopFeature> {
  if (!owner.installed || owner.enabled === false || !owner.generation) return null
  const dependencies = owner.featureDependencies ?? []
  const dependency = (id: string) => {
    const required = dependencies.find((item) => item.id === id)
    return (
      required &&
      features.find(
        (item) =>
          item.id === id &&
          item.installed &&
          item.enabled !== false &&
          featureManifestSdk.satisfiesVersion(item.version, required.version)
      )
    )
  }
  if (action.when === 'project.bound' && !projectBound) return null
  if (
    action.when &&
    action.when !== 'project.bound' &&
    !dependency(action.when.slice('dependency.'.length, -'.enabled'.length))
  )
    return null
  const provider =
    action.call.featureId ??
    dependencies.find((item) => action.call.module === `feature:${item.id}`)?.id ??
    owner.id
  return provider === owner.id ? owner : (dependency(provider) ?? null)
}

import type { ToolCategoryId, ToolProviderDescriptor, ToolProviderKind } from '@shared/types'
import type { VelaTool } from '../ToolTypes'

type AnyVelaTool = VelaTool<any>

/** provider 输出给 ToolRegistry 的单个工具注册项。 */
interface ToolProviderRegistration {
  /** 工具名，也是模型调用时使用的 function name。 */
  name: string
  /** 工具定义本体。 */
  tool: AnyVelaTool
  /** 工具最终归属类别。 */
  categoryId: ToolCategoryId
  /** 显式声明允许覆盖已存在的同名工具。 */
  override?: boolean
}

/**
 * 工具来源抽象。
 *
 * 内置工具、插件工具或未来远程工具都可以实现这个接口，再由 ToolRegistry 统一纳管。
 */
interface ToolProvider {
  /** provider 唯一 id；重复注册需要显式 override，卸载时也用它定位。 */
  readonly id: string
  /** provider 类型，用于 UI 展示和诊断。 */
  readonly kind: ToolProviderKind
  /** provider 可读名称。 */
  readonly label: string
  /** 显式声明允许替换已存在的同 id provider。 */
  readonly override?: boolean
  /** 延迟列出工具，方便 provider 在注册时动态决定可暴露内容。 */
  listTools(): Iterable<ToolProviderRegistration>
}

/** 把 provider 元信息标准化成共享层 descriptor。 */
function describeToolProvider(
  provider: Pick<ToolProvider, 'id' | 'kind' | 'label'>,
  toolCount: number,
  enabled = true
): ToolProviderDescriptor {
  return {
    id: provider.id,
    kind: provider.kind,
    label: provider.label,
    enabled,
    toolCount,
  }
}

export { describeToolProvider }
export type { ToolProvider, ToolProviderRegistration }

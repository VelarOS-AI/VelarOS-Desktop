import { toNullable } from '@velaros-ai/core'
import type {
  SystemOpenApplicationOptions,
  SystemOpenApplicationResult,
  SystemOpenPathResult,
  SystemRevealPathResult,
} from '@velaros-ai/system'

import type {
  DesktopIntegrationCapabilityId,
  DesktopIntegrationDescriptor,
  SystemOpenPathOptions,
} from '@velaros/ipc'

interface SystemIntegration {
  readonly descriptor: DesktopIntegrationDescriptor
  openPath?: (path: string, options?: SystemOpenPathOptions) => Promise<SystemOpenPathResult>
  revealPath?: (path: string) => Promise<SystemRevealPathResult>
  openApplication?: (
    application: string,
    options?: SystemOpenApplicationOptions
  ) => Promise<SystemOpenApplicationResult>
}

/**
 * 系统集成注册表。
 *
 * 平台相关能力（打开路径、定位文件、打开应用）通过 integration 注册进来；
 * 领域层按 capability 查找第一个可用实现。
 */
class IntegrationRegistry {
  private readonly integrations = new Map<string, SystemIntegration>()

  /** 注册一个系统集成实现。 */
  public register(integration: SystemIntegration): this {
    this.integrations.set(integration.descriptor.id, integration)
    return this
  }

  /** 返回所有 integration 描述。 */
  public listDescriptors(): DesktopIntegrationDescriptor[] {
    return [...this.integrations.values()].map((integration) => integration.descriptor)
  }

  /** 根据能力查找第一个支持该 capability 的 integration。 */
  public getIntegrationFor(
    capability: DesktopIntegrationCapabilityId
  ): Nullable<SystemIntegration> {
    return toNullable(
      [...this.integrations.values()].find((integration) =>
        integration.descriptor.capabilities.includes(capability)
      )
    )
  }
}

export type { SystemIntegration }
export { IntegrationRegistry }

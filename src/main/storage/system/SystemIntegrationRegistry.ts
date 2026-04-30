import type {
  SystemCapabilityId,
  SystemIntegrationDescriptor,
  SystemOpenApplicationOptions,
  SystemOpenApplicationResult,
  SystemOpenPathOptions,
  SystemOpenPathResult,
  SystemRevealPathResult,
} from '@shared/types'

interface SystemIntegration {
  readonly descriptor: SystemIntegrationDescriptor
  openPath?: (path: string, options?: SystemOpenPathOptions) => Promise<SystemOpenPathResult>
  revealPath?: (path: string) => Promise<SystemRevealPathResult>
  openApplication?: (
    application: string,
    options?: SystemOpenApplicationOptions
  ) => Promise<SystemOpenApplicationResult>
}

class SystemIntegrationRegistry {
  private readonly integrations = new Map<string, SystemIntegration>()

  register(integration: SystemIntegration): this {
    this.integrations.set(integration.descriptor.id, integration)
    return this
  }

  listDescriptors(): SystemIntegrationDescriptor[] {
    return [...this.integrations.values()].map((integration) => integration.descriptor)
  }

  getIntegrationFor(capability: SystemCapabilityId): SystemIntegration | null {
    return (
      [...this.integrations.values()].find((integration) =>
        integration.descriptor.capabilities.includes(capability)
      ) ?? null
    )
  }
}

export type { SystemIntegration }
export { SystemIntegrationRegistry }

import type {
  SystemDefaultEditorOption,
  SystemIntegrationDescriptor,
  SystemOpenApplicationOptions,
  SystemOpenApplicationResult,
  SystemOpenPathOptions,
  SystemOpenPathResult,
  SystemRevealPathResult,
} from '@shared/types'
import { AppError } from '@shared/error'
import type { ConfigStore } from '../../storage/config/ConfigStore'
import type { SystemDefaultEditorStore } from '../../storage/system/SystemDefaultEditorStore'
import type { SystemIntegrationRegistry } from '../../storage/system/SystemIntegrationRegistry'

class SystemDesktopOperator {
  constructor(
    private readonly systemIntegrationRegistry: SystemIntegrationRegistry,
    private readonly configStore: ConfigStore,
    private readonly systemDefaultEditorStore: SystemDefaultEditorStore
  ) {}

  async listDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    return this.systemDefaultEditorStore.listDefaultEditors()
  }

  listIntegrationDescriptors(): SystemIntegrationDescriptor[] {
    return this.systemIntegrationRegistry.listDescriptors()
  }

  async openPath(path: string): Promise<SystemOpenPathResult> {
    const integration = this.systemIntegrationRegistry.getIntegrationFor('open-path')
    if (!integration?.openPath) {
      throw new AppError('PLATFORM', '当前没有可用的路径打开能力')
    }

    const options: SystemOpenPathOptions = {
      editor: this.configStore.getSystemConfig().defaultEditor,
    }

    return integration.openPath(path, options)
  }

  async revealPath(path: string): Promise<SystemRevealPathResult> {
    const integration = this.systemIntegrationRegistry.getIntegrationFor('reveal-path')
    if (!integration?.revealPath) {
      throw new AppError('PLATFORM', '当前没有可用的路径定位能力')
    }

    return integration.revealPath(path)
  }

  async openApplication(
    application: string,
    options?: SystemOpenApplicationOptions
  ): Promise<SystemOpenApplicationResult> {
    const integration = this.systemIntegrationRegistry.getIntegrationFor('open-application')
    if (!integration?.openApplication) {
      throw new AppError('PLATFORM', '当前没有可用的应用启动能力')
    }

    return integration.openApplication(application, options)
  }
}

export { SystemDesktopOperator }

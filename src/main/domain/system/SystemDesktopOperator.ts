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

/**
 * 桌面操作器。
 *
 * 负责把“打开路径/定位路径/打开应用”这些平台能力转发给当前注册的 system integration，
 * 并读取配置里的默认编辑器偏好。
 */
class SystemDesktopOperator {
  constructor(
    private readonly systemIntegrationRegistry: SystemIntegrationRegistry,
    private readonly configStore: ConfigStore,
    private readonly systemDefaultEditorStore: SystemDefaultEditorStore
  ) {}

  /** 列出系统可选默认编辑器。 */
  async listDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    return this.systemDefaultEditorStore.listDefaultEditors()
  }

  /** 返回已注册 integration 的描述，用于系统 overview 展示能力。 */
  listIntegrationDescriptors(): SystemIntegrationDescriptor[] {
    return this.systemIntegrationRegistry.listDescriptors()
  }

  /** 用默认编辑器或系统默认方式打开路径。 */
  async openPath(path: string): Promise<SystemOpenPathResult> {
    const integration = this.systemIntegrationRegistry.getIntegrationFor('open-path')
    if (!integration?.openPath) {
      throw new AppError('PLATFORM', '当前没有可用的路径打开能力')
    }

    const options: SystemOpenPathOptions = {
      editor: this.configStore.store.system.defaultEditor,
    }

    return integration.openPath(path, options)
  }

  /** 在 Finder/Explorer 中定位路径。 */
  async revealPath(path: string): Promise<SystemRevealPathResult> {
    const integration = this.systemIntegrationRegistry.getIntegrationFor('reveal-path')
    if (!integration?.revealPath) {
      throw new AppError('PLATFORM', '当前没有可用的路径定位能力')
    }

    return integration.revealPath(path)
  }

  /** 打开指定应用。 */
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

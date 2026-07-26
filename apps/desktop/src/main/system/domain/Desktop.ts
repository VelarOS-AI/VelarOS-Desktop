import { AppError } from '@velaros-ai/core/error'
import type { SystemIntegrationDescriptor, SystemOpenApplicationOptions, SystemOpenApplicationResult, SystemOpenPathResult, SystemRevealPathResult } from '@velaros-ai/system-tools'

import type { SystemOpenPathOptions } from '@velaros/ipc'
import type { SystemDefaultEditorOption } from '@velaros/ipc'

import type { ConfigStore } from '../../config/Store'
import type { DefaultEditorStore } from '../storage/integrations/DefaultEditor'
import type { IntegrationRegistry } from '../storage/integrations/Registry'

import {
  type DesktopPointerDriver,
  type DesktopPointerDriverStatus,
  UnsupportedDesktopPointerDriver,
} from './DesktopPointer'

/**
 * 桌面操作器。
 *
 * 负责把“打开路径/定位路径/打开应用”这些平台能力转发给当前注册的 system integration，
 * 也持有未来系统级指针自动化的驱动插槽，并读取配置里的默认编辑器偏好。
 */
class DesktopOperator {
  constructor(
    private readonly integrations: IntegrationRegistry,
    private readonly configStore: ConfigStore,
    private readonly defaultEditor: DefaultEditorStore,
    private readonly pointerDriver: DesktopPointerDriver = new UnsupportedDesktopPointerDriver()
  ) {}

  /** 列出系统可选默认编辑器。 */
  public async listDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    return this.defaultEditor.listDefaultEditors()
  }

  /** 返回已注册 integration 的描述，用于系统 overview 展示能力。 */
  public listIntegrationDescriptors(): SystemIntegrationDescriptor[] {
    return this.integrations.listDescriptors()
  }

  /** 返回系统级指针驱动状态；浏览器运行时不依赖这个能力。 */
  public getPointerDriverStatus(): DesktopPointerDriverStatus {
    return this.pointerDriver.getStatus()
  }

  /** 用默认编辑器或系统默认方式打开路径。 */
  public async openPath(
    path: string,
    openOptions: SystemOpenPathOptions = {}
  ): Promise<SystemOpenPathResult> {
    const integration = this.integrations.getIntegrationFor('open-path')
    if (!integration?.openPath) {
      throw new AppError('PLATFORM', '当前没有可用的路径打开能力')
    }

    const options: SystemOpenPathOptions = {
      editor: openOptions.editor ?? this.configStore.store.system.defaultEditor,
    }

    return integration.openPath(path, options)
  }

  /** 在 Finder/Explorer 中定位路径。 */
  public async revealPath(path: string): Promise<SystemRevealPathResult> {
    const integration = this.integrations.getIntegrationFor('reveal-path')
    if (!integration?.revealPath) {
      throw new AppError('PLATFORM', '当前没有可用的路径定位能力')
    }

    return integration.revealPath(path)
  }

  /** 打开指定应用。 */
  public async openApplication(
    application: string,
    options?: SystemOpenApplicationOptions
  ): Promise<SystemOpenApplicationResult> {
    const integration = this.integrations.getIntegrationFor('open-application')
    if (!integration?.openApplication) {
      throw new AppError('PLATFORM', '当前没有可用的应用启动能力')
    }

    return integration.openApplication(application, options)
  }
}

export { DesktopOperator }

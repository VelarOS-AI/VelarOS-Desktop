/**
 * ConfigIpc — Config 相关 IPC 注册适配器
 */
import type { AppConfigMap, ConfigKeyValue } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { WebSearchSettingsService } from '../../application/services/WebSearchSettingsService'

import { type IpcAdapter } from './IpcEndpoint'
import { IpcEndpoint } from './IpcEndpoint'

class ConfigIpc extends IpcEndpoint implements IpcAdapter {
  constructor(
    private readonly configService: ConfigServiceApi,
    private readonly webSearch: WebSearchSettingsService
  ) {
    super()
  }

  /** 注册配置读取和写入通道。 */
  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Config_Get, (_event, key: string): AppConfigMap[ConfigKeyValue] =>
      // 配置键校验及磁盘初始化属于服务/存储边界。
      this.configService.getConfigByKeyPublic(key)
    )

    this.handleResult(
      IpcChannel.Config_Set,
      (_event, key: string, value: unknown): AppConfigMap[ConfigKeyValue] =>
        // value 来自 renderer，服务层返回实际写入的规范快照。
        this.configService.setConfigByKeyPublic(key, value)
    )
    this.handleResult(IpcChannel.Config_GetWebSearchSettings, () => this.webSearch.getSettings())
    this.handleResult(IpcChannel.Config_UpdateWebSearchSettings, (_event, update) =>
      this.webSearch.update(update)
    )
  }
}

/** 为配置服务创建 IPC 入口。 */
export function createConfigIpc(
  service: ConfigServiceApi,
  webSearch: WebSearchSettingsService
): IpcAdapter {
  return new ConfigIpc(service, webSearch)
}

/**
 * ConfigIpc — Config 相关 IPC 注册适配器
 */
import type {
  AppConfigMap,
  ConfigKeyValue,
  ModSettingsPatchRequest,
  ModSettingsValuesByMod,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from './'

import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { IpcAdapter } from './'

class ConfigIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly configService: ConfigServiceApi) {
    super()
  }

  /** 注册配置读取和写入通道。 */
  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Config_Get, (_event, key: string): AppConfigMap[ConfigKeyValue] =>
      // key 的合法性和默认值兜底由 ConfigService/ConfigStore 处理。
      this.configService.getConfigByKeyPublic(key)
    )

    this.handleResult(IpcChannel.Config_Set, (_event, key: string, value: unknown): void => {
      // value 来自 renderer，传入服务层做 schema 归一化。
      this.configService.setConfigByKeyPublic(key, value)
    })

    this.handleResult(IpcChannel.Config_GetModSettings, (): ModSettingsValuesByMod =>
      this.configService.getModSettings()
    )

    this.handleResult(
      IpcChannel.Config_PatchModSettings,
      (_event, request: ModSettingsPatchRequest): ModSettingsValuesByMod =>
        // 分片写：只碰 request.modId 这一格，回写后的全量视图当返回值供渲染层直接落状态。
        this.configService.patchModSettings(request.modId, request.values)
    )
  }
}

/** 为配置服务创建 IPC 入口。 */
export function createConfigIpc(service: ConfigServiceApi): IpcAdapter {
  return new ConfigIpc(service)
}

/**
 * ConfigIpcAdapter — Config 相关 IPC 注册适配器
 */
import { IpcChannel } from '@shared/constants/ipc'
import type { AppConfigMap, ConfigKeyValue } from '@shared/constants/config'
import type { ConfigService } from '../services/config/ConfigService'
import { BaseIpcAdapter } from './BaseIpcAdapter'

export class ConfigIpcAdapter extends BaseIpcAdapter {
  constructor(private readonly configService: ConfigService) {
    super()
  }

  /** 注册配置读取和写入通道。 */
  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Config_Get, (_event, key: string): AppConfigMap[ConfigKeyValue] =>
      // key 的合法性和默认值兜底由 ConfigService/ConfigStore 处理。
      this.configService.getConfigByKeyPublic(key)
    )

    this.handleResult(IpcChannel.Config_Set, (_event, key: string, value: unknown): void => {
      // value 来自 renderer，保持 unknown 传入服务层做 schema 归一化。
      this.configService.setConfigByKeyPublic(key, value)
    })
  }
}

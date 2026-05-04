/**
 * ConfigIpcAdapter — Config 相关 IPC 注册适配器
 */
import { ipcMain } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'
import type { ConfigService } from '../services/config/ConfigService'

export class ConfigIpcAdapter {
  private registered = false

  constructor(private readonly configService: ConfigService) {}

  register(): void {
    if (this.registered) return

    ipcMain.handle(IpcChannel.Config_Get, (_event, key: string) =>
      Result.wrap(async () => this.configService.getConfigByKeyPublic(key))
    )

    ipcMain.handle(IpcChannel.Config_Set, (_event, key: string, value: unknown) =>
      Result.wrap(async () => {
        this.configService.setConfigByKeyPublic(key, value)
      })
    )

    this.registered = true
  }
}

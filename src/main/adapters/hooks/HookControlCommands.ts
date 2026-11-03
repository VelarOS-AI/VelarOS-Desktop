import { IpcChannel } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import type { ConfigServiceApi } from '../../application/services/ConfigService'
import { mergeHookConfigPatch, redactControlPlaneConfig } from '../../domain/rules/HooksConfig'
import { type IpcTransportApi } from '../ipc/IpcTransport'

import type { VelarHookCommandAdapters } from './VelarHookCommandGateway'

export interface HookControlCommandsOptions {
  config: Pick<ConfigServiceApi, 'chatConfig' | 'systemConfig'>
  renderer: Pick<IpcTransportApi['renderer'], 'broadcast'>
  controlPlaneAccess(): boolean
}

/** 配置命令使用正式服务写入，并同步当前窗口的配置视图。 */
interface HookControlCommandsApi extends Pick<VelarHookCommandAdapters, 'configOp'> {}

export class HookControlCommands implements HookControlCommandsApi {
  constructor(private readonly options: HookControlCommandsOptions) {}

  public readonly configOp: HookControlCommandsApi['configOp'] = async (command) => {
    this.assertControlAccess()
    const { config } = this.options
    if (command.key === 'chat') {
      if (command.op === 'patch') {
        config.chatConfig = mergeHookConfigPatch(config.chatConfig, command.patch ?? {})
        this.broadcastConfig('chat')
      }
      return {
        key: 'chat',
        patched: command.op === 'patch',
        config: redactControlPlaneConfig(config.chatConfig),
      }
    }
    if (command.op === 'patch') {
      const patch = command.patch ?? {}
      config.systemConfig = mergeHookConfigPatch(config.systemConfig, patch)
      this.broadcastConfig('system')
    }
    return {
      key: 'system',
      patched: command.op === 'patch',
      config: redactControlPlaneConfig(config.systemConfig),
    }
  }

  private broadcastConfig(key: 'chat' | 'system'): void {
    this.options.renderer.broadcast(IpcChannel.Config_ChangedExternally, { key })
  }

  private assertControlAccess(): void {
    if (!this.options.controlPlaneAccess())
      throw new AppError(
        'VALIDATION',
        'FEATURE_GATED: control-plane ops require an official/administrator account.'
      )
  }
}

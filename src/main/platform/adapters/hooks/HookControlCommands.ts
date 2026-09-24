import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { IpcChannel } from '@velaros/ipc'
import type { SystemModOverview } from '@velaros/ipc'
import { isAppResourcePluginId } from '@shared/constants/appResourcePlugins'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { IpcTransportApi } from '../ipc'
import type { AppResourcePluginInstallerApi } from '../../infrastructure/resources/AppResourcePluginInstaller'
import type { AppResourcePluginServiceApi } from '../../infrastructure/resources/AppResourcePluginService'
import type { VelarHookCommandAdapters } from './VelarHookCommandGateway'
import { mergeHookConfigPatch, redactControlPlaneConfig } from '../../domain/rules/HooksConfig'
import { normalizeHookText } from '../../domain/rules/HooksEvents'

/** 宿主 Mod 管理入口，返回与设置页相同的目录及启停回执。 */
export interface HookModAccess {
  getOverview(): Promise<SystemModOverview>
  setEnabled(id: string, enabled: boolean): Promise<{ ok: boolean; reloadRequired: boolean }>
}

export interface HookControlCommandsOptions {
  config: Pick<ConfigServiceApi, 'chatConfig' | 'systemConfig'>
  resources: Pick<AppResourcePluginServiceApi, 'listCatalog' | 'setEnabled'>
  installer: Pick<AppResourcePluginInstallerApi, 'install'>
  mods: HookModAccess
  renderer: Pick<IpcTransportApi['renderer'], 'broadcast'>
  controlPlaneAccess(): boolean
}

/** 配置、资源与治理命令使用正式服务写入，并同步当前窗口的配置视图。 */
export interface HookControlCommandsApi extends Pick<
  VelarHookCommandAdapters,
  'modOp' | 'pluginOp' | 'configOp'
> {}

export class HookControlCommands implements HookControlCommandsApi {
  private readonly log = Log.tag('HookControlCommands')

  constructor(private readonly options: HookControlCommandsOptions) {}

  public readonly modOp: HookControlCommandsApi['modOp'] = async (command) => {
    if (command.op === 'list') {
      const overview = await this.options.mods.getOverview()
      return { overview }
    }
    const modId = normalizeHookText(command.modId)
    if (!modId) throw new AppError('VALIDATION', 'modId is required for set_enabled.')
    const enabled = command.enabled ?? false
    const activation = await this.options.mods.setEnabled(modId, enabled)
    const overview = await this.options.mods.getOverview()
    return { modId, enabled, ...activation, overview }
  }

  public readonly pluginOp: HookControlCommandsApi['pluginOp'] = async (command) => {
    const { resources, installer } = this.options
    if (command.op === 'list') return { catalog: resources.listCatalog() }
    const pluginId = normalizeHookText(command.pluginId)
    if (!isAppResourcePluginId(pluginId))
      throw new AppError('VALIDATION', `Unknown resource plugin: ${String(command.pluginId)}`)
    if (command.op === 'install') {
      // 安装 owner 持有并发任务和退出回收，Hook 返回接收回执，目录提供进度。
      void installer.install(pluginId).catch((error) => {
        this.log.warn('Hook resource installation failed', { pluginId, error })
      })
      return { installStarted: true, pluginId, catalog: resources.listCatalog() }
    }
    const enabled = command.enabled ?? false
    return { pluginId, enabled, catalog: resources.setEnabled(pluginId, enabled) }
  }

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

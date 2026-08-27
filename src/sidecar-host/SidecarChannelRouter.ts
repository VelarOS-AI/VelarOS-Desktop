import { AppError } from '@velaros-ai/core/error'

import { IpcChannel } from '@velaros/ipc'
import {
  isSidecarChannel,
  type SidecarChannel,
  SidecarChannelSchemas,
} from '@velaros/ipc/sidecarChannelSchemas'

import type { SidecarDomains } from './SidecarComposition'
import { resolveSidecarAppVersion } from './SidecarHostIdentity'

/**
 * 通道路由：把信封里的 `channel` 接到本波次点亮的真实服务实例上。
 *
 * 每条通道进出各校验一次（`@velaros/ipc/sidecarChannelSchemas`）。出方向也校验是刻意的：
 * 传输层是产品对壳的**契约面**，一个形状不对的响应在壳侧只会变成一次难查的渲染异常，
 * 在这里当场变成一条点名通道的错误更便宜。
 *
 * 表里没有的通道一律拒绝，不做「先透传着看看」——那等于把 252 个通道名全部当成已实现。
 */

/** 单条通道的处理器：拿到已校验的请求载荷，答未校验的结果。 */
type SidecarChannelHandler = (payload: unknown) => Promise<unknown>

class SidecarChannelRouter {
  private readonly handlers: Readonly<Record<SidecarChannel, SidecarChannelHandler>>

  constructor(domains: SidecarDomains) {
    this.handlers = {
      [IpcChannel.App_GetVersion]: async () => resolveSidecarAppVersion(),
      [IpcChannel.Config_Get]: async (payload) =>
        domains.configService.getConfigByKeyPublic(payload as string),
      [IpcChannel.Chat_LoadAllSessionStates]: async () => domains.chatStateStore.loadAllSessions(),
      [IpcChannel.Chat_LoadFolderRegistry]: async () => domains.folderRegistryStore.load(),
    }
  }

  /** 本波次已点亮的通道名（诊断与冒烟用）。 */
  public get channels(): readonly string[] {
    return Object.keys(this.handlers)
  }

  /**
   * 校验请求 → 调服务 → 校验响应。
   *
   * 三类失败都以 `AppError` 抛出，由传输层折成信封的 `error` 段；调用方拿到的永远是
   * 「点名了通道、点名了失败在哪一侧」的消息。
   */
  public async dispatch(channel: string, payload: unknown): Promise<unknown> {
    if (!isSidecarChannel(channel))
      throw new AppError(
        'NOT_FOUND',
        `通道 ${channel} 未在 sidecar-host 点亮。本波次（P1-W2）只服务 ${this.channels.join('、')}。`,
        undefined,
        { channel }
      )

    const schema = SidecarChannelSchemas[channel]
    const request = schema.request.safeParse(payload)
    if (!request.success)
      throw new AppError('VALIDATION', `通道 ${channel} 的请求载荷不合契约。`, request.error, {
        channel,
      })

    const result = await this.handlers[channel](request.data)

    const response = schema.response.safeParse(result)
    if (!response.success)
      throw new AppError('VALIDATION', `通道 ${channel} 的响应不合契约。`, response.error, {
        channel,
      })

    return response.data
  }
}

export { SidecarChannelRouter }
export type { SidecarChannelHandler }

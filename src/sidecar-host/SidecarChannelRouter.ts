import type {
  ChatAbortRequest,
  ChatStreamSnapshotRequest,
} from '@velaros-ai/agent/protocol'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ListProviderModelsRequest, ValidateProviderRuntimeRequest } from '@velaros-ai/model'

import type {
  ChatLoadOlderMessagesRequest,
  ChatSaveSessionStateRequest,
  ChatSendRequest,
  ConfigKeyValue,
} from '@velaros/ipc'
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
 *
 * ## 发送是「受理」不是「执行完」
 * `chat:send` 立刻答 `null`，一轮执行的全部结果经推送通道下行（与 Electron 侧
 * `IpcRequestContract<…, void>` 同解）。若改成等 run 结束再答：一次多分钟的执行会占住一个
 * 请求 id，中途断线时壳既拿不到响应、也丢了这段流——而流本来是可重放的。
 */

/** 单条通道的处理器：拿到已校验的请求载荷，答未校验的结果。 */
type SidecarChannelHandler = (payload: unknown) => Promise<unknown>

class SidecarChannelRouter {
  private readonly log = Log.tag('SidecarChannelRouter')
  private readonly handlers: Readonly<Record<SidecarChannel, SidecarChannelHandler>>

  constructor(domains: SidecarDomains) {
    const { chatExecution } = domains

    this.handlers = {
      [IpcChannel.App_GetVersion]: async () => resolveSidecarAppVersion(),
      [IpcChannel.Config_Get]: async (payload) =>
        domains.configService.getConfigByKeyPublic(payload as string),
      [IpcChannel.Config_Set]: async (payload) => {
        const [key, value] = payload as [ConfigKeyValue, Record<string, unknown>]
        domains.configService.setConfigByKeyPublic(key, value)
        return null
      },
      [IpcChannel.Chat_LoadAllSessionStates]: async () => domains.chatStateStore.loadAllSessions(),
      [IpcChannel.Chat_LoadFolderRegistry]: async () => domains.folderRegistryStore.load(),
      [IpcChannel.Chat_LoadOlderMessages]: async (payload) => {
        const request = payload as ChatLoadOlderMessagesRequest
        return domains.chatStateStore.loadOlderMessages(
          request.sessionId,
          request.beforeIndex,
          request.count,
          request.branchId
        )
      },
      [IpcChannel.Chat_SaveSessionState]: async (payload) => {
        const request = payload as ChatSaveSessionStateRequest
        // 快照缺席 = 只登记会话存在（与 Electron 侧同解）；写路径自己处理这一档。
        if (request.snapshot) {
          await domains.chatStateStore.saveSession(request.sessionId, request.snapshot)
        }
        return null
      },
      [IpcChannel.Chat_Send]: async (payload) => {
        // 与 Electron 侧 `ChatIpc` 的 `chat:send` 逐字同序：先准入断言，再交给协调器。
        // 在这里先断言一次（而不是只靠托管执行内部那次）的价值是**失败形态**：这里抛出
        // 会变成一条被拒的请求，壳当场知道这轮没被受理；只靠里面那次的话，壳会先拿到
        // 「受理了」再在流上看到 error 终态——对一个从一开始就不可能跑的请求，前者更诚实。
        chatExecution.authGate.assertAuthenticated()
        const request = payload as ChatSendRequest
        // 不 await：协调器内部已把失败折成流上的 error 终态帧。这里的 catch 只兜住
        // 协调器自身的意外抛出（它 catch 之外的那一小段），免得变成未处理的 rejection。
        void chatExecution.executionCoordinator
          .run(chatExecution.streamTarget, request)
          .catch((error: unknown) => {
            this.log.error('chat 执行在协调器之外抛出', AppError.from(error))
          })
        return null
      },
      [IpcChannel.Chat_Abort]: async (payload) => {
        const request = payload as ChatAbortRequest
        return chatExecution.executionService.abortSourceSession(request.sessionId)
      },
      [IpcChannel.Chat_GetStreamSnapshots]: async (payload) => {
        const request = payload as Nullable<ChatStreamSnapshotRequest>
        return chatExecution.snapshotStore.getSnapshots(request?.cursors)
      },
      [IpcChannel.Model_ListProviderModels]: async (payload) =>
        domains.modelService.listProviderModels(payload as ListProviderModelsRequest),
      [IpcChannel.Model_ValidateProviderRuntime]: async (payload) =>
        domains.modelService.validateProviderRuntime(payload as ValidateProviderRuntimeRequest),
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
        `通道 ${channel} 未在 sidecar-host 点亮。本波次（P2a-1）只服务 ${this.channels.join('、')}。`,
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

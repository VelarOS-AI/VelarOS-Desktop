import type { ChatAbortRequest, ChatStreamSnapshotRequest } from '@velaros-ai/agent/protocol'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ListProviderModelsRequest, ValidateProviderRuntimeRequest } from '@velaros-ai/model'

import type {
  ChatLoadOlderMessagesRequest,
  ChatSaveSessionStateRequest,
  ChatSendRequest,
  ConfigKeyValue,
  DesktopProjectRootMutationRequest,
  DesktopSessionRequest,
  WorkspaceProjectListDirectoryRequest,
  WorkspaceProjectReadFileRequest,
  WorkspaceProjectSearchContentRequest,
  WorkspaceProjectSearchEntriesRequest,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'
import {
  isSidecarChannel,
  type SidecarChannel,
  SidecarChannelSchemas,
} from '@velaros/ipc/sidecarChannelSchemas'

import { userFacingError } from '@shared/errors/UserFacingError'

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
 * `chat:send` 在标准会话桥确认准入后答 `null`，一轮执行的全部结果经推送通道下行（与 Electron 侧
 * `IpcRequestContract<…, void>` 同解）。若改成等 run 结束再答：一次多分钟的执行会占住一个
 * 请求 id，中途断线时壳既拿不到响应、也丢了这段流——而流本来是可重放的。
 *
 * ## 会话 id 由壳给，路由不替它编
 * project 域的每条通道都带 `sessionId`，而这里**没有** Electron 侧那层
 * `withResolvedDesktopSession`：它在 `sessionId` 缺席时回落到 `window:{发送窗口 id}`，
 * 前提是「请求来自一个窗口」。sidecar 没有窗口，回落只能编出一个假会话——而会话正是项目
 * 授权的判据本身（`hasKnownUserRoot`）。所以缺席在 wire schema 上就被拒（`min(1)`），
 * 路由拿到的 `sessionId` 永远是壳说出口的那个。
 */

/** 单条通道的处理器：拿到已校验的请求载荷，答未校验的结果。 */
type SidecarChannelHandler = (payload: unknown) => Promise<unknown>

class SidecarChannelRouter {
  private readonly log = Log.tag('SidecarChannelRouter')
  private readonly handlers: Readonly<Record<SidecarChannel, SidecarChannelHandler>>
  private closing = false
  private shutdownCompletion: Nullable<Promise<void>> = null
  private readonly dispatches = new Set<Promise<unknown>>()
  private readonly submissions = new Map<Promise<void>, string>()

  constructor(private readonly domains: SidecarDomains) {
    const { chatExecution, projectRead } = domains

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
          const receipt = await domains.chatStateStore.saveSession(
            request.sessionId,
            request.snapshot
          )
          if (receipt.status !== 'committed')
            throw userFacingError(
              'STORAGE_WRITE_FAILED',
              '会话快照未提交。',
              { key: 'errors.storage.streamRecoveryUnavailable' },
              { context: { sessionId: request.sessionId, reason: receipt.reason } }
            )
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
        const submission = chatExecution.sessionBridge.submit(chatExecution.streamTarget, request)
        this.submissions.set(submission.completed, request.sessionId)
        void submission.completed.then(
          () => this.submissions.delete(submission.completed),
          (error: unknown) => {
            this.submissions.delete(submission.completed)
            this.log.warn('侧车聊天提交已结束并返回错误', AppError.from(error))
          }
        )
        await submission.accepted
        return null
      },
      [IpcChannel.Chat_Abort]: async (payload) => {
        const request = payload as ChatAbortRequest
        return chatExecution.sessionBridge.cancel(request.sessionId)
      },
      [IpcChannel.Chat_GetStreamSnapshots]: async (payload) => {
        const request = payload as Nullable<ChatStreamSnapshotRequest>
        return chatExecution.snapshotStore.getSnapshots(request?.cursors)
      },
      [IpcChannel.Model_ListProviderModels]: async (payload) =>
        domains.modelService.listProviderModels(payload as ListProviderModelsRequest),
      [IpcChannel.Model_ValidateProviderRuntime]: async (payload) =>
        domains.modelService.validateProviderRuntime(payload as ValidateProviderRuntimeRequest),
      [IpcChannel.Project_ListDirectory]: async (payload) =>
        projectRead.projectSurfaceService.listDirectory(
          payload as WorkspaceProjectListDirectoryRequest
        ),
      [IpcChannel.Project_ReadFile]: async (payload) =>
        projectRead.projectSurfaceService.readFile(payload as WorkspaceProjectReadFileRequest),
      [IpcChannel.Project_SearchEntries]: async (payload) =>
        projectRead.projectSurfaceService.searchEntries(
          payload as WorkspaceProjectSearchEntriesRequest
        ),
      [IpcChannel.Project_SearchContent]: async (payload) =>
        projectRead.projectSurfaceService.searchContent(
          payload as WorkspaceProjectSearchContentRequest
        ),
      [IpcChannel.Desktop_GetSpaceOverview]: async (payload) =>
        projectRead.spaceSessions.getOverview((payload as DesktopSessionRequest).sessionId),
      // 三条 root 变更与 Electron 侧 `DesktopSpaceService` 逐字同序：先改状态，再从同一个
      // 门面读回最新 overview。答 overview 而不是 void，是为了让壳不必在每次绑定之后再发一次
      // 刷新请求——那个来回中间隔着一次别的绑定，就会把旧快照写回界面。
      [IpcChannel.Project_AddRoot]: async (payload) => {
        const request = payload as DesktopProjectRootMutationRequest
        projectRead.spaceSessions.addProjectRoot(request.sessionId, request.path, {
          activate: request.activate,
        })
        return projectRead.spaceSessions.getOverview(request.sessionId)
      },
      [IpcChannel.Project_RemoveRoot]: async (payload) => {
        const request = payload as DesktopProjectRootMutationRequest
        projectRead.spaceSessions.removeProjectRoot(request.sessionId, request.path)
        return projectRead.spaceSessions.getOverview(request.sessionId)
      },
      [IpcChannel.Project_SetActiveRoot]: async (payload) => {
        const request = payload as DesktopProjectRootMutationRequest
        // `scope` 只有 `'project'` 一支，产品的门面同样只是收下它——写在这里是为了与
        // Electron 侧调用形态逐字对齐，而不是让 sidecar 私自省掉一个契约字段。
        projectRead.spaceSessions.setActiveProjectRoot(
          request.sessionId,
          request.path,
          request.scope ?? 'project'
        )
        return projectRead.spaceSessions.getOverview(request.sessionId)
      },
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
    if (this.closing) throw new AppError('UNAVAILABLE', 'Sidecar is shutting down.')
    const operation = this.dispatchAccepted(channel, payload)
    this.dispatches.add(operation)
    try { return await operation } finally { this.dispatches.delete(operation) }
  }

  /** 关闭准入后收束已提交执行和在途写请求，最后提交流恢复日志。 */
  public shutdown(): Promise<void> {
    this.closing = true
    this.shutdownCompletion ??= Promise.resolve().then(async () => {
      const { chatExecution } = this.domains
      // disposeAsync 同步关闭执行准入，防准备期请求在退出过程中迟到启动。
      const disposal = chatExecution.executionService.disposeAsync()
      const cancellations = [...new Set(this.submissions.values())].map((sessionId) =>
        chatExecution.sessionBridge.cancel(sessionId)
      )
      const settling = [...this.dispatches, ...this.submissions.keys()]
      const cleanupResults = await Promise.allSettled([disposal, ...cancellations])
      // 执行/请求拒绝本身已有各自回执，退出只需等待它们完成清理。
      await Promise.allSettled(settling)
      const flushResults = await Promise.allSettled([chatExecution.snapshotStore.flush()])
      const failures = [...cleanupResults, ...flushResults].flatMap((result) =>
        result.status === 'rejected' ? [result.reason] : []
      )
      if (failures.length) throw new AggregateError(failures, 'Sidecar shutdown did not complete cleanly.')
    })
    return this.shutdownCompletion
  }

  private async dispatchAccepted(channel: string, payload: unknown): Promise<unknown> {
    if (!isSidecarChannel(channel))
      throw new AppError(
        'NOT_FOUND',
        `通道 ${channel} 未在 sidecar-host 点亮。已点亮的是 ${this.channels.join('、')}。`,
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

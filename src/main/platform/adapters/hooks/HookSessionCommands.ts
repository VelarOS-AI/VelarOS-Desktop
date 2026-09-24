import { randomUUID } from 'node:crypto'
import { isEmpty, optionalWhen, toNullable, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { BrowserWindow } from 'electron'
import { IpcChannel } from '@velaros/ipc'
import type { ScheduledTaskCreateInput, AppBrowserPreviewWindowRequest } from '@velaros/ipc'
import { inferWorkspaceSpaceFromBindings } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { parseOptionalWorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  resolveSpaceRuntimeAvailability,
  type SpaceRuntimeGateProbes,
} from '@shared/capabilities/DesktopSpaceRuntimeGates'
import type { SessionExecutionRouterApi } from '../../application/runtime/SessionExecutionRouter'
import type { SessionInspectionApi } from '../../application/services/SessionInspectionService'
import type { RuntimeInspectionApi } from '../../application/services/RuntimeInspectionService'
import type { HookWindowCommandsApi } from './HookWindowCommands'
import type { HookGuideCommandsApi } from './HookGuideCommands'
import type { HookTaskDeliveryApi } from './VelarHookTaskDeliveryRegistry'
import type { VelarHookRuntimeApi } from './VelarHookRuntime'
import type { VelarHookCommandAdapters } from './VelarHookCommandGateway'
import type { PeerCoordinationApi } from './PeerCoordinationService'
import type { HookPendingCard, HookBrowserPreviewState, HookBrowserFrameSource } from '../../domain/types/HooksTypes'
import type { SessionLease } from '../../domain/types/AccountTypes'
import { fingerprintHookTask } from '../../domain/rules/HooksCommands'
import { normalizeHookText } from '../../domain/rules/HooksEvents'
import { resolveHookCardResults, blockingHookCards } from '../../domain/rules/HooksConfirmation'

export interface HookSessionCommandsOptions {
  runtime: Pick<VelarHookRuntimeApi, 'listEvents'>
  sessions: Pick<
    SessionInspectionApi,
    | 'resolveHookSessionSpace'
    | 'handleLoadSessionTranscript'
    | 'handleLoadSessionDebug'
    | 'handleListHookSessions'
  >
  inspection: Pick<RuntimeInspectionApi, 'status' | 'wait'>
  execution: SessionExecutionRouterApi
  windows: Pick<HookWindowCommandsApi, 'focus' | 'send'>
  guides: Pick<HookGuideCommandsApi, 'requestApproval'>
  delivery: Pick<HookTaskDeliveryApi, 'deliver'>
  peers: PeerCoordinationApi
  spaceRuntimeGateProbes: SpaceRuntimeGateProbes
  resolveWindow(): Nullable<BrowserWindow>
  abort(
    window: Nullable<BrowserWindow>,
    input: { sessionId: string; reason: Nullable<string> },
    authorization: SessionLease
  ): Promise<{ aborted: boolean; engine: boolean; retainedInputIds?: string[] }>
  browserPreview?: {
    show(input: {
      target: AppBrowserPreviewWindowRequest
      ownerWindow: BrowserWindow
    }): Promise<HookBrowserPreviewState>
    describe(): HookBrowserFrameSource
  }
}

/** 会话命令经当前执行路由控制任务，桌面服务只提供调度、预览和中断反馈端口。 */
export interface HookSessionCommandsApi extends Omit<
  VelarHookCommandAdapters,
  | 'pluginOp'
  | 'modOp'
  | 'navigatePage'
  | 'configOp'
  | 'guideOp'
  | 'focusSession'
  | 'captureWindow'
  | 'bridgePing'
  | 'resolveSessionId'
> {}

export class HookSessionCommands implements HookSessionCommandsApi {
  constructor(private readonly options: HookSessionCommandsOptions) {}

  public readonly resolveSendTargetSpaceAvailability: HookSessionCommandsApi['resolveSendTargetSpaceAvailability'] =
    async (input) =>
      resolveSpaceRuntimeAvailability(
        (await this.options.sessions.resolveHookSessionSpace(input.sessionId)) ??
          parseOptionalWorkspaceSpaceKind(input.requestedSpace, 'hook.send_task.space') ??
          inferWorkspaceSpaceFromBindings(input),
        this.options.spaceRuntimeGateProbes
      )

  public readonly sendTask: HookSessionCommandsApi['sendTask'] = async (command, authorization) => {
    const sessionId = command.sessionId.trim()
    const { window, surface } = await this.options.windows.focus(sessionId, {
      waitBridgeReady: true,
      authorization,
    })
    const currentAvailability = await this.resolveSendTargetSpaceAvailability({
      sessionId,
      requestedSpace: command.space,
      workspaceRoot: normalizeHookText(command.workspaceRoot),
      browserSiteUrl: normalizeHookText(command.browserSiteUrl),
    })
    if (!currentAvailability.available)
      throw new AppError('UNAVAILABLE', `SPACE_UNAVAILABLE: ${currentAvailability.space}`)
    const imageAttachments = (command.imageAttachments ?? [])
      .filter((item) => !!item?.data?.trim() && item.mediaType?.startsWith('image/'))
      .slice(0, 4)

    const commandId = command.id?.trim() || `hook:${randomUUID()}`
    const task = {
      sessionId,
      workspaceRoot: toOptional(normalizeHookText(command.workspaceRoot)),
      space: toOptional(command.space),
      folderId: toOptional(normalizeHookText(command.folderId)),
      browserSiteUrl: toOptional(normalizeHookText(command.browserSiteUrl)),
      engineId: toOptional(command.engineId),
      messageId: commandId,
      message: command.message.trim(),
      config: toOptional(command.config),
      imageAttachments: isEmpty(imageAttachments) ? undefined : imageAttachments,
    }
    await this.options.delivery.deliver({
      commandId,
      sessionId,
      fingerprint: fingerprintHookTask(task, imageAttachments),
      sender: window.webContents,
      authorization,
      dispatch: (hookSubmission) =>
        this.options.windows.send(window, authorization, IpcChannel.Chat_HookSendTask, {
          ...task,
          timestamp: Date.now(),
          hookSubmission,
        }),
    })
    return {
      accepted: true,
      commandId,
      messageId: commandId,
      sessionId,
      surface,
      windowFocused: true,

      space: currentAvailability.space,
      spaceAvailability: currentAvailability,
    }
  }

  public readonly abortSession: HookSessionCommandsApi['abortSession'] = async (
    command,
    authorization
  ) => {
    const outcome = await this.options.abort(
      this.options.resolveWindow(),
      {
        sessionId: command.sessionId.trim(),
        reason: normalizeHookText(command.reason),
      },
      authorization
    )
    return {
      requested: true,
      ...outcome,
    }
  }

  public readonly provideGuidance: HookSessionCommandsApi['provideGuidance'] = async (
    command,
    authorization
  ) => {
    const sessionId = command.sessionId.trim()
    const messageId = command.id?.trim() || `hook-guidance:${randomUUID()}`
    const timestamp = Date.now()
    const { window: guidanceWindow } = await this.options.windows.focus(sessionId, {
      authorization,
    })
    const runtime = await this.options.execution.resolve(sessionId)
    authorization.assertCurrent()
    await runtime.guidance(
      {
        messageId,
        timestamp,
        role: 'user',
        textBlocks: [command.message.trim()],
        toolCalls: [],
      },
      authorization
    )
    this.options.windows.send(guidanceWindow, authorization, IpcChannel.Chat_HookProvideGuidance, {
      sessionId,
      messageId,
      message: command.message.trim(),
      timestamp,
    })
    return {
      delivered: true,
    }
  }

  public readonly provideInput: HookSessionCommandsApi['provideInput'] = async (
    command,
    authorization
  ) => {
    await this.options.windows.focus(command.sessionId.trim(), {
      authorization,
    })
    const runtime = await this.options.execution.resolve(command.sessionId.trim())
    authorization.assertCurrent()
    await runtime.input(command.answer.trim())
    return { delivered: true }
  }

  public readonly showBrowserPreview: HookSessionCommandsApi['showBrowserPreview'] = async (
    command,
    authorization
  ) => {
    const showBrowserPreviewWindow = this.options.browserPreview?.show
    if (!showBrowserPreviewWindow) {
      throw new AppError('VALIDATION', 'Browser picture-in-picture window is unavailable.')
    }

    const sessionId = command.sessionId.trim()
    const browserScopeId = normalizeHookText(command.browserScopeId)
    const { window: ownerWindow } = await this.options.windows.focus(sessionId, {
      authorization,
    })
    authorization.assertCurrent()
    const windowState = await showBrowserPreviewWindow({
      target: {
        sessionId,
        browserScopeId: toOptional(browserScopeId),
        title: normalizeHookText(command.title) ?? `Browser ${browserScopeId ?? sessionId}`,
        locale: command.locale === 'en-US' ? 'en-US' : 'zh-CN',
      },
      ownerWindow,
    })
    return {
      opened: true,
      ...windowState,
      frameSource: this.options.browserPreview!.describe(),
    }
  }

  public readonly getStatus: HookSessionCommandsApi['getStatus'] = async (command) => ({
    snapshot: this.options.runtime.listEvents({
      sessionId: command.sessionId.trim(),
      limit: 50,
    }),
  })

  public readonly getTranscript: HookSessionCommandsApi['getTranscript'] = async (command) =>
    this.options.sessions.handleLoadSessionTranscript({
      sessionId: command.sessionId.trim(),
      limit: command.limit,
    })

  public readonly getDebug: HookSessionCommandsApi['getDebug'] = async (command) =>
    this.options.sessions.handleLoadSessionDebug({
      sessionId: command.sessionId.trim(),
      limit: command.limit,
      full: command.full,
    })

  public readonly resolveConfirmation: HookSessionCommandsApi['resolveConfirmation'] = async (
    command,
    authorization
  ) => {
    const sessionId = command.sessionId.trim()
    const rejectionMessage = toOptional(normalizeHookText(command.rejectionMessage))
    const { window } = await this.options.windows.focus(sessionId, {
      waitBridgeReady: true,
      authorization,
    })
    const runtime = await this.options.execution.resolve(sessionId)
    const pendingCards = await this.readPendingCards(sessionId, command.confirmationId)
    const resolution = resolveHookCardResults(command.cardResults, pendingCards, command.approved)
    this.options.windows.send(window, authorization, IpcChannel.Chat_HookResolveConfirmation, {
      sessionId,
      confirmationId: command.confirmationId,
    })
    await runtime.approve({
      confirmationId: command.confirmationId,
      approved: command.approved,
      rejectionMessage,
      userActionCardResults: optionalWhen(!isEmpty(resolution.results), resolution.results),
    })
    return {
      resolved: true,
      approved: command.approved,
      cardResultCount: resolution.results.length,
      cardResultSource: resolution.source,

      pendingCardCount: blockingHookCards(pendingCards).length,

      uncoveredCards: resolution.uncovered,

      rejectionMessageSent: !!rejectionMessage,
    }
  }

  public readonly getRuntimeStatus: HookSessionCommandsApi['getRuntimeStatus'] = async (
    command
  ) => {
    const status = await this.options.inspection.status({
      sessionId: command.sessionId.trim(),
    })
    return { ...status }
  }

  public readonly waitForIdle: HookSessionCommandsApi['waitForIdle'] = async (
    command,
    authorization
  ) => {
    const status = await this.options.inspection.wait(
      {
        sessionId: command.sessionId.trim(),
        timeoutMs: command.timeoutMs,
        startupGraceMs: command.startupGraceMs,
      },
      authorization
    )
    return { ...status }
  }

  public readonly listSessions: HookSessionCommandsApi['listSessions'] = async () =>
    this.options.sessions.handleListHookSessions()

  public readonly listPeers: HookSessionCommandsApi['listPeers'] = async (command) => ({
    ...(await this.options.peers.listPeers(command.sessionId.trim())),
  })

  public readonly sendPeerMessage: HookSessionCommandsApi['sendPeerMessage'] = async (
    command,
    authorization
  ) => {
    const data = await this.options.peers.sendPeerMessage(
      {
        fromSessionId: command.sessionId.trim(),
        toSessionId: command.toSessionId.trim(),
        message: command.message.trim(),
      },
      authorization
    )
    return { ...data }
  }

  public readonly spawnMember: HookSessionCommandsApi['spawnMember'] = async (
    command,
    authorization
  ) => {
    const data = await this.options.peers.spawnMember(
      {
        fromSessionId: command.sessionId.trim(),
        purpose: command.purpose.trim(),
        initialTask: command.initialTask.trim(),
        timeoutMs: command.timeoutMs,
        requestApproval: (input) => this.options.guides.requestApproval(input, authorization),
      },
      authorization
    )
    return { ...data }
  }

  private async readPendingCards(
    sessionId: string,
    confirmationId?: string
  ): Promise<HookPendingCard[]> {
    const status = await this.options.inspection.status({ sessionId })
    if (!confirmationId || status.pendingConfirmation?.confirmationId !== confirmationId)
      throw new AppError(
        'VALIDATION',
        'Confirmation changed. Read runtime and reply with its confirmationId.'
      )
    return status.pendingConfirmation.userActionCards ?? []
  }
}

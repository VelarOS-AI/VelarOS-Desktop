import type { BrowserWindow } from 'electron'
import type {
  AgentEvent,
  ChatSendRequest,
  SerializedMessage,
  StreamExecutionGraphPayload,
  StreamStatePayload,
  TeamStrategy,
} from '@shared/types'
import { TeamStrategyOrder } from '@shared/constants/team'
import type { ConfigService } from '../../config/ConfigService'
import { ExecutionService } from '../../../domain/execution'
import { ChatMessageHelper } from './ChatMessageHelper'
import { ChatStreamHelper } from './ChatRuntimeHelper'
import { getWindowSessionId } from '../../utils/WindowSessionHelper'
import { AgentPermissionPolicy } from './AgentPermissionPolicy'
import { TeamExecutionService } from '../../team/TeamExecutionService'

class ChatExecutionCoordinator {
  constructor(
    private readonly executionService: ExecutionService,
    private readonly teamExecutionService: TeamExecutionService,
    private readonly messageHelper: ChatMessageHelper,
    private readonly permissionPolicy: AgentPermissionPolicy,
    private readonly configService: ConfigService
  ) {}

  async run(window: BrowserWindow, payload: ChatSendRequest | SerializedMessage[]): Promise<void> {
    const request = this.normalizeRequest(window.id, payload)
    const chatConfig = this.configService.getChatConfig()
    const systemConfig = this.configService.getSystemConfig()
    const streamHelper = new ChatStreamHelper({
      windowId: window.id,
      window,
    })
    const requestModel = request.model?.trim() ?? ''

    const executionParams = {
      sourceSessionId: request.sessionId,
      messages: this.messageHelper.toModelMessages(request.messages),
      config: {
        maxSteps: systemConfig.maxSteps,
        provider: chatConfig.provider,
        model: requestModel || chatConfig.model,
        apiKey: chatConfig.apiKey,
        baseURL: chatConfig.baseURL,
        locale: request.locale,
        sessionId: request.sessionId,
        windowId: window.id,
        grantedPermissions: this.permissionPolicy.resolveGrantedPermissions(),
      },
      onEvent: (agentEvent: AgentEvent) => streamHelper.handleEvent(agentEvent),
      onExecutionState: (executionState: StreamStatePayload) =>
        streamHelper.handleExecutionState(executionState),
      onExecutionDebug: (debugPayload: StreamExecutionGraphPayload) =>
        streamHelper.handleExecutionDebug(debugPayload),
    }

    if (systemConfig.agentExperienceMode === 'team-agent') {
      await this.teamExecutionService.run({
        ...executionParams,
        teamStrategy: this.normalizeTeamStrategy(request.teamStrategy, systemConfig.teamStrategy),
      })
      return
    }

    await this.executionService.runChatExecution(executionParams)
  }

  private normalizeRequest(
    windowId: number,
    payload: ChatSendRequest | SerializedMessage[]
  ): ChatSendRequest {
    if (Array.isArray(payload)) {
      return {
        sessionId: getWindowSessionId(windowId),
        messages: payload,
      }
    }

    return payload
  }

  private normalizeTeamStrategy(
    strategy: ChatSendRequest['teamStrategy'],
    fallback: TeamStrategy
  ): TeamStrategy {
    return typeof strategy === 'string' && TeamStrategyOrder.includes(strategy as TeamStrategy)
      ? (strategy as TeamStrategy)
      : fallback
  }
}

export { ChatExecutionCoordinator }

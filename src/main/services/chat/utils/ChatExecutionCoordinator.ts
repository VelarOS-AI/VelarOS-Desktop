import type { BrowserWindow } from 'electron'
import { AppError } from '@shared/error'
import { ChatRuntimeEvents } from '@shared/types'
import type { ChatSendRequest, TeamStrategy } from '@shared/types'
import { TeamStrategyOrder } from '@shared/constants/team'
import type { ConfigService } from '../../config/ConfigService'
import { ChatMessageHelper } from './ChatMessageHelper'
import { ChatStreamHelper } from './ChatRuntimeHelper'
import { AgentPermissionPolicy } from './AgentPermissionPolicy'
import { SoloExecutionService } from '../../solo/SoloExecutionService'
import { TeamExecutionService } from '../../team/TeamExecutionService'
import { ExecutionEventBus } from '../../../events/ExecutionEventBus'

class ChatExecutionCoordinator {
  private readonly log = Log.tag('ChatExecutionCoordinator')

  constructor(
    private readonly soloExecutionService: SoloExecutionService,
    private readonly teamExecutionService: TeamExecutionService,
    private readonly messageHelper: ChatMessageHelper,
    private readonly permissionPolicy: AgentPermissionPolicy,
    private readonly configService: ConfigService
  ) {}

  async run(window: BrowserWindow, request: ChatSendRequest): Promise<void> {
    const streamHelper = new ChatStreamHelper({
      windowId: window.id,
      window,
      sourceSessionId: request.sessionId,
    })
    let hasStreamFailureEvent = false
    const events = new ExecutionEventBus({
      agent: (agentEvent) => {
        if (
          agentEvent.type === 'runtime' &&
          (agentEvent.payload.kind === 'error' || agentEvent.payload.kind === 'aborted')
        ) {
          hasStreamFailureEvent = true
        }

        streamHelper.handleEvent(agentEvent)
      },
      state: (executionState) => streamHelper.handleExecutionState(executionState),
      debug: (debugPayload) => streamHelper.handleExecutionDebug(debugPayload),
    })

    try {
      const chatConfig = this.configService.getChatConfig()
      const systemConfig = this.configService.getSystemConfig()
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
          promptFeatures: request.promptFeatures,
          selectedSkillIds: request.selectedSkillIds,
          grantedPermissions: this.permissionPolicy.resolveGrantedPermissions(),
        },
        events,
      }

      if (systemConfig.agentExperienceMode === 'team') {
        await this.teamExecutionService.run({
          ...executionParams,
          teamStrategy: this.normalizeTeamStrategy(request.teamStrategy, systemConfig.teamStrategy),
        })
        return
      }

      await this.soloExecutionService.run(executionParams)
    } catch (error) {
      const appError = AppError.from(error)
      this.log.error('chat execution failed', appError)

      if (!hasStreamFailureEvent) {
        events.emitRuntime(ChatRuntimeEvents.error(appError.message, appError.code))
      }
    }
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

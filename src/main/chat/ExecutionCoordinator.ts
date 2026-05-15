import type { BrowserWindow } from 'electron'

import { type ChatMessageHelper } from '@velaros/agent-runtime'
import { type AgentPermissionPolicy } from '@velaros/agent-runtime'

import { TeamStrategyOrder } from '@shared/constants/team'
import { AppError } from '@shared/error'
import type { ChatSendRequest, CodingOrchestratorMode, TeamStrategy } from '@shared/types'
import { ChatRuntimeEvents } from '@shared/types'

import type { ConfigService } from '../config/Service'
import { ExecutionEventBus } from '../execution/Events'
import { type SoloExecutionService } from '../execution/Solo'
import { type TeamExecutionService } from '../execution/team/Service'

import { ChatStreamBridge } from './StreamBridge'

/**
 * 聊天执行协调器。
 *
 * ChatService 到这里之后，请求会被转换成 Agent 执行参数：
 * 1. 创建 Desktop stream bridge 和事件总线，把执行状态发回 renderer。
 * 2. 读取系统/聊天配置，合并当前请求里临时选择的模型和技能。
 * 3. 根据 agentExperienceMode 选择 solo 或 team 执行路径。
 */
class ChatExecutionCoordinator {
  private readonly log = Log.tag('ChatExecutionCoordinator')

  constructor(
    /** 单 Agent 执行路径。 */
    private readonly soloExecutionService: SoloExecutionService,
    /** 团队计划/多 worker 执行路径。 */
    private readonly teamExecutionService: TeamExecutionService,
    /** 把 renderer 消息结构转换为 AI SDK ModelMessage。 */
    private readonly messageHelper: ChatMessageHelper,
    /** 将 UI 权限配置整理成 AgentConfig 里的 grantedPermissions。 */
    private readonly permissionPolicy: AgentPermissionPolicy,
    /** 每次执行开始时读取最新系统配置和模型配置。 */
    private readonly configService: ConfigService
  ) {}

  async run(window: BrowserWindow, request: ChatSendRequest): Promise<void> {
    // TODO[主链路-11]: 协调器开始把 chat request 转成执行上下文；streamBridge 负责把模型/工具事件送回 renderer。
    const streamBridge = new ChatStreamBridge({
      windowId: window.id,
      window,
      sourceSessionId: request.sessionId,
    })
    let hasStreamFailureEvent = false
    // 事件总线把 agent 文本、工具事件、状态图和调试图统一转成 renderer stream。
    const events = new ExecutionEventBus({
      agent: (agentEvent) => {
        if (
          agentEvent.type === 'runtime' &&
          (agentEvent.payload.kind === 'error' || agentEvent.payload.kind === 'aborted')
        ) {
          hasStreamFailureEvent = true
        }

        streamBridge.handleEvent(agentEvent)
      },
      state: (executionState) => streamBridge.handleExecutionState(executionState),
      debug: (debugPayload) => streamBridge.handleExecutionDebug(debugPayload),
    })

    try {
      // 配置在执行开始时取快照，避免一次执行过程中 UI 改配置造成行为漂移。
      const chatConfig = this.configService.chatConfig
      const systemConfig = this.configService.systemConfig
      const requestModel = request.model?.trim() ?? ''
      const useSoloCoordinator =
        systemConfig.agentExperienceMode === 'solo' && request.orchestratorMode === 'on'
      const orchestratorMode: CodingOrchestratorMode = useSoloCoordinator ? 'on' : 'off'

      // TODO[主链路-12]: 这里形成本次模型执行快照：消息历史、provider/model、权限、技能和 session/window 信息都会透传到 AgentRunner。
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
          orchestratorMode,
          selectedSkillIds: request.selectedSkillIds,
          developerContext: request.developerContext ?? null,
          grantedPermissions: this.permissionPolicy.resolveGrantedPermissions(),
        },
        events,
      }

      if (systemConfig.agentExperienceMode === 'team' || useSoloCoordinator) {
        // team 模式或 Solo 编排器模式先规划再调度多个 worker；策略可由本次请求临时覆盖。
        await this.teamExecutionService.run({
          ...executionParams,
          teamStrategy: this.normalizeTeamStrategy(request.teamStrategy, systemConfig.teamStrategy),
        })
        return
      }

      // TODO[主链路-13]: 本例按默认 solo 模式追踪；team 模式会先规划/调度 worker，不属于这条“一轮模型调用”示例主线。
      await this.soloExecutionService.run(executionParams)
    } catch (error) {
      const appError = AppError.from(error)
      this.log.error('chat execution failed', appError)

      if (!hasStreamFailureEvent) {
        // 如果下游已经发过 error/aborted，就不重复发，避免 UI 出现双错误。
        events.emitRuntime(ChatRuntimeEvents.error(appError.message, appError.code))
      }
    }
  }

  private normalizeTeamStrategy(
    strategy: ChatSendRequest['teamStrategy'],
    fallback: TeamStrategy
  ): TeamStrategy {
    // 防御 renderer 传入旧值/非法值；不合法时回落到系统配置。
    return typeof strategy === 'string' && TeamStrategyOrder.includes(strategy)
      ? (strategy)
      : fallback
  }
}

export { ChatExecutionCoordinator }

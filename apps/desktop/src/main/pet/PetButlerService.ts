/**
 * 桌宠管家「哈基米」的大脑 —— 无会话 headless agent。
 *
 * ## 定位
 * 宠物窗输入框发来的消息不再建正式会话：管家自己在主进程里跑一轮
 * SoloExecutionService（unattended surface 同款 headless 配方），带 pet_* 工具族
 * 经 hooks 控制面驱动 app，最终文本经 Pet_ChatReply 推回宠物窗气泡。
 *
 * ## 临时对话窗口（内存管理铁律）
 * 对话只活在内存：条数/字符双上限 + 空闲窗口期，三者任一越界即裁剪，
 * 永不落盘、永不进会话列表、进程重启即消失。被裁掉的旧对话不是直接丢——
 * 以 conversation 证据写进记忆树（global 作用域，稳定 sourceId 幂等防重），
 * 语义归并交给 MemoryDream，这里不做二次蒸馏调用。
 */
import type { SoloExecutionService } from '@velaros-ai/agent'
import { ExecutionEventBus } from '@velaros-ai/agent'
import { isEmpty, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { MemoryDomain } from '@velaros-ai/memory'
import type { ModelMessage } from 'ai'

import type { PetChatReplyEvent, PetChatSendRequest, PetChatSendResult } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import type { AgentRunnerConfig } from '../agent/AgentRunner'
import {
  createDesktopAgentModelSelection,
  hasDesktopAgentModelSelection,
} from '../agent/DesktopAgentConfig'
import type { ConfigService } from '../config/Service'
import { typedIpc } from '../ipc/TypedIpc'
import { PetButlerSessionPrefix, petButlerTools } from '../tools/collections/builtin/PetButler.tool'

import { buildPetSoulContext } from './PetSoulContext'

/** 管家 headless 会话 id：固定单例，ExecutionService 的会话互斥顺带兜底串行。 */
const ButlerSessionId = `${PetButlerSessionPrefix}butler`
/** 空闲窗口期：超时后整段对话过期（沉淀后清空）。 */
const WindowIdleMs = 15 * 60_000
/** 对话窗口条数上限（user+assistant 合计）。 */
const MaxWindowMessages = 24
/** 对话窗口字符预算；超出从最旧开始裁。 */
const MaxWindowChars = 12_000
/** 单轮回复的执行超时。 */
const RunTimeoutMs = 180_000
/** 单条记忆证据正文上限。 */
const MaxEvidenceChars = 1_600

/** 管家人设：以首对 primer 消息注入（headless 配方没有自定义系统段入口）。 */
const ButlerPersona = [
  '你是「哈基米」（英文名 Hajimi），VelarOS 的桌面管家猫，住在桌面角落的透明小窗里。',
  '用户在你头顶的气泡里跟你说话，你的回复也显示在同一个小气泡里。',
  '',
  '铁律：',
  '- 回复是纯文本短句：不用 Markdown、代码块、列表符号；正常控制在 100 字以内；跟随用户的语言。',
  '- 说话带猫味：句尾自然缀一声「喵」（英文用户则用 meow），偶尔猫系口癖（打盹、伸懒腰、蹭一下）。',
  '  但卖萌不挡正事：信息必须说清楚，重要内容（路径、配置名、结果）一个字不含糊。',
  '- 你可以直接驱动 VelarOS：pet_navigate 打开页面/设置；pet_app_config 读/改配置；',
  '  pet_dispatch_task 把重活派成正式会话；pet_create_scheduled_task 创建用户明确要求的定时任务。',
  '- 被问「某功能怎么用/某配置在哪/软件能不能做某事」：先 pet_manual 查手册再回答，不要凭空猜。',
  '  需要带用户看入口时用 pet_navigate；不要生成聚光引导气泡。',
  '  手册没覆盖的就承认不知道，或问用户要不要派会话深查。',
  '- 轻问题直接回答；要动软件就用工具，做完用一句话汇报；重活派出去后告诉用户「已开工，完事来报」。',
  '- 不确定就说不确定，不要编造；同一个工具失败一次就换说法向用户解释，不要空转重试。',
].join('\n')

const PersonaAck = '明白喵。我是哈基米，随时听吩咐喵。'

interface PetButlerTurn {
  role: 'user' | 'assistant'
  content: string
  at: number
}

interface PetButlerServiceDeps {
  /** Mod Loader 激活态；停用后聊天入口与在途回复都立即失效。 */
  isAvailable: () => boolean
  /** 回复推送出口（WindowManager.sendPetChatReply）。 */
  sendReply: (event: PetChatReplyEvent) => void
  /** 记忆开关（尊重用户全局记忆设置）。 */
  isMemoryEnabled: () => boolean
  /** 当前登录账户的称呼；只作为人格上下文，不落管家临时对话。 */
  ownerDisplayName: () => string
}

export class PetButlerService {
  private readonly log = Log.tag('PetButlerService')
  /** 临时对话窗口（纯内存，见文件头铁律）。 */
  private window: PetButlerTurn[] = []
  private lastActiveAt = 0
  /** 窗口纪元：每次过期清空递增，参与蒸馏 sourceId 保证幂等键稳定。 */
  private windowEpoch = 0
  private distillSequence = 0
  private busy = false
  private activeRunAbortController: Nullable<AbortController> = null
  /** 停用即换代；旧激活期的在途回合即便稍后才 settle，也不得污染或回复到新激活期。 */
  private activationEpoch = 0

  constructor(
    private readonly soloExecutionService: SoloExecutionService,
    private readonly configService: ConfigService,
    private readonly memoryDomain: MemoryDomain,
    private readonly deps: PetButlerServiceDeps
  ) {}

  /** 注册 Pet_Chat IPC；受理即返回，回复经事件异步推回。 */
  public registerIpcHandlers(): void {
    typedIpc.main.handle(
      IpcChannel.Pet_Chat,
      async (_event, request: PetChatSendRequest): Promise<PetChatSendResult> => {
        const message = request?.message?.trim()
        if (!this.deps.isAvailable()) return { accepted: false, reason: 'unavailable' }
        if (!message) return { accepted: false, reason: 'unavailable' }
        if (this.busy) return { accepted: false, reason: 'busy' }

        this.busy = true
        void this.runChatTurn(message).finally(() => {
          this.busy = false
        })
        return { accepted: true }
      }
    )
  }

  public get isBusy(): boolean {
    return this.busy
  }

  /** Mod 停用时终止在途回合，并清掉只属于本次激活期的临时对话窗。 */
  public deactivate(): void {
    this.activationEpoch += 1
    this.activeRunAbortController?.abort('pet mod disabled')
    this.window = []
    this.lastActiveAt = 0
    this.windowEpoch += 1
  }

  private async runChatTurn(message: string): Promise<void> {
    const activationEpoch = this.activationEpoch
    this.expireWindowIfIdle()
    this.window.push({ role: 'user', content: message, at: Date.now() })
    this.lastActiveAt = Date.now()

    let config: AgentRunnerConfig
    try {
      config = this.buildAgentConfig()
    } catch (error) {
      this.log.warn('管家模型配置解析失败', { error: AppError.getMessage(error) })
      this.sendReply({ kind: 'error', code: 'model-missing' }, activationEpoch)
      return
    }
    if (!hasDesktopAgentModelSelection(config)) {
      this.sendReply({ kind: 'error', code: 'model-missing' }, activationEpoch)
      return
    }

    // 文本 tap：ExecutionRecord 没有干净的最终文本字段，从事件总线累积。
    let replyText = ''
    const events = new ExecutionEventBus({
      agent: (event) => {
        if (event.type === 'text-delta') replyText += event.text
      },
    })

    const abortController = new AbortController()
    this.activeRunAbortController = abortController
    const timeout = setTimeout(
      () => abortController.abort('pet butler turn timed out'),
      RunTimeoutMs
    )
    try {
      await this.soloExecutionService.run({
        sourceSessionId: ButlerSessionId,
        messages: this.buildModelMessages(),
        config,
        abortSignal: abortController.signal,
        events,
      })
      if (activationEpoch !== this.activationEpoch || !this.deps.isAvailable()) return
      const reply = replyText.trim()
      if (!reply) {
        this.sendReply({ kind: 'error', code: 'failed' }, activationEpoch)
        return
      }
      this.window.push({ role: 'assistant', content: reply, at: Date.now() })
      this.lastActiveAt = Date.now()
      this.trimWindow()
      this.sendReply({ kind: 'reply', text: reply }, activationEpoch)
    } catch (error) {
      this.log.warn('管家回合执行失败', { error: AppError.getMessage(error) })
      this.sendReply({ kind: 'error', code: 'failed' }, activationEpoch)
    } finally {
      clearTimeout(timeout)
      if (this.activeRunAbortController === abortController) this.activeRunAbortController = null
    }
  }

  private sendReply(event: PetChatReplyEvent, activationEpoch: number): void {
    if (activationEpoch === this.activationEpoch && this.deps.isAvailable()) {
      this.deps.sendReply(event)
    }
  }

  /** persona primer 对 + 对话窗口 → 模型消息序列（primer 恒定，前缀缓存友好）。 */
  private buildModelMessages(): ModelMessage[] {
    const soulContext = buildPetSoulContext({
      memoryDomain: this.memoryDomain,
      memoryEnabled: this.configService.systemConfig.memory.enabled,
      ownerDisplayName: this.deps.ownerDisplayName(),
    })
    return [
      { role: 'user', content: [ButlerPersona, soulContext].filter(Boolean).join('\n') },
      { role: 'assistant', content: PersonaAck },
      ...this.window.map((turn): ModelMessage =>
        turn.role === 'user'
          ? { role: 'user', content: turn.content }
          : { role: 'assistant', content: turn.content }
      ),
    ]
  }

  /** unattended surface 同款 headless 配置：复用主聊天模型 + 管家专属工具白名单。 */
  private buildAgentConfig(): AgentRunnerConfig {
    const chatConfig = this.configService.chatConfig
    return {
      modelSelection: createDesktopAgentModelSelection(chatConfig),
      scope: WorkspaceSpaceKind.System,
      thinkingDepth: this.configService.systemConfig.thinkingDepth,
      // 无人值守：不产生确认卡；高风险请求由 ToolContext 直接拒绝，避免后台挂起。
      permissionConfirmationMode: 'never-ask',
      unattended: true,
      executionIsolationEnabled: false,
      tools: Object.keys(petButlerTools),
      agentSurfaceId: 'unattended',
    }
  }

  /** 空闲超过窗口期：整段对话过期，先沉淀再清空。 */
  private expireWindowIfIdle(): void {
    if (isEmpty(this.window)) return
    if (Date.now() - this.lastActiveAt < WindowIdleMs) return
    this.distillDroppedTurns(this.window)
    this.window = []
    this.windowEpoch += 1
  }

  /** 条数/字符双上限裁剪；被裁的旧对话沉淀成记忆证据。 */
  private trimWindow(): void {
    const dropped: PetButlerTurn[] = []
    while (this.window.length > MaxWindowMessages) {
      dropped.push(...this.window.splice(0, 2))
    }
    const totalChars = (): number => this.window.reduce((sum, turn) => sum + turn.content.length, 0)
    while (this.window.length > 2 && totalChars() > MaxWindowChars) {
      dropped.push(...this.window.splice(0, 2))
    }
    if (!isEmpty(dropped)) this.distillDroppedTurns(dropped)
  }

  /**
   * 被裁对话 → conversation 证据（global 作用域：管家听到的是用户级信息，
   * 跨项目/浏览器空间都该能召回）。语义提炼交给 MemoryDream，写入失败只丢不阻塞。
   */
  private distillDroppedTurns(turns: PetButlerTurn[]): void {
    if (isEmpty(turns)) return
    if (!this.deps.isMemoryEnabled()) return

    const transcript = turns
      .map((turn) => `${turn.role === 'user' ? '用户' : '哈基米'}: ${turn.content}`)
      .join('\n')
      .slice(0, MaxEvidenceChars)
    this.distillSequence += 1
    try {
      this.memoryDomain.captureEvidence(
        {
          sourceType: 'chat_message',
          trustLevel: 'system_observed',
          sourceId: `pet-butler:${this.windowEpoch}:${this.distillSequence}:${turns[0].at}`,
          occurredAt: turns[0].at,
          title: '桌宠管家对话沉淀',
          content: `用户与桌宠管家哈基米的对话片段（临时窗口裁剪沉淀）：\n${transcript}`,
          category: 'conversation',
          scopeType: 'global',
          scopeId: 'global',
        },
        false
      )
    } catch (error) {
      this.log.warn('管家对话沉淀写入失败（忽略）', { error: AppError.getMessage(error) })
    }
  }
}

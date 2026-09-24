import type { UserActionCard } from '@velaros-ai/agent/protocol'
import { createManualApprovalOptions } from '@velaros-ai/agent/tool-contract'
import { z } from 'zod'

import { userFacingError } from '@shared/errors/UserFacingError'

import type { PeerApprovalRequest, PeerCoordinationApi } from '../../../platform/adapters/hooks/PeerCoordinationService'
import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import { defineVelaTool, type ToolContext } from '../../ToolTypes'

/**
 * 同伴面工具：让一条会话看见同组的其他会话、给它们发消息、并在需要时申请多开一条。
 *
 * 与派子 agent（`agent:dispatch`）的分工是这一页存在的全部理由，两者**不是**同一件事的大小号：
 *
 * | | 子 agent | 同组会话 |
 * |---|---|---|
 * | 生命周期 | 绑在发起者的一轮里，返回即消失 | 独立，用户关掉才结束 |
 * | 用户可见 | 过程不可见，只交回一个结果 | 一等公民，有自己的界面位置 |
 * | 通信 | 单向，只能最后返回一次 | 双向，可以边干边互相通报 |
 * | 用户能否介入 | 不能 | 能，随时接手打字纠偏 |
 *
 * 所以判据是：需要一个**答案**就派子 agent；需要一个能被用户看着、随时接手、能持续对话的
 * **并行工作面**才申请同组会话。后者消耗的是用户事后要自己管理的资源，因此必须过批准门。
 */

/** 同伴面服务的运行期句柄；由装配根在工具注册前注入（工具不自己拿主进程单例）。 */
let peerCoordination: Nullable<PeerCoordinationApi> = null

function setPeerCoordinationService(service: PeerCoordinationApi): void {
  peerCoordination = service
}

function requirePeerCoordination(): PeerCoordinationApi {
  if (!peerCoordination)
    throw userFacingError(
      'UNAVAILABLE',
      '同伴面服务尚未装配；peer:* 工具不可用（装配根未调用 setPeerCoordinationService）。',
      { key: 'errors.peer.serviceUnavailable' }
    )
  return peerCoordination
}

const listPeers = defineVelaTool<Record<string, never>>({
  name: 'peer:list',
  role: 'inspect',
  category: 'agent-control',
  summary: '列出与当前会话同组（同一个对话）的其他会话。',
  suitable: [
    '想给同组的另一条会话发消息前，先确认它的会话 id 和它在哪个工作区。',
    '想知道这个对话里此刻还有哪些并行工作面在跑。',
  ],
  forbidden: ['这不是列出全机器的会话：只有同组成员可寻址，跨组不可见也不可达。'],
  usage: ['无需参数。返回里 isSelf 为 true 的那条就是你自己。'],
  examples: [{}],
  notes: [
    'enginePowered 为 true 的成员由外部 agent 引擎执行，它们收得到消息，但不吃 Velar 的运行中干预。',
  ],
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => requirePeerCoordination().listPeers(ctx.sessionId),
})

const sendPeerMessageSchema = z.object({
  to_session_id: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe(
      parameterDescription({
        description: '目标同伴的会话 id；用 peer:list 拿到。必须与你同组。',
      })
    ),
  message: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .describe(
      parameterDescription({
        description: '要发给对方的内容。会带你的署名落进对方会话，成为它的新一轮。',
      })
    ),
})

const sendPeerMessage = defineVelaTool<z.input<typeof sendPeerMessageSchema>>({
  name: 'peer:send',
  role: 'control',
  category: 'agent-control',
  summary: '给同组的另一条会话发一条署名消息（不抢占用户界面焦点）。',
  suitable: [
    '你要动的文件/资源可能和同组另一条会话冲突，先打个招呼。',
    '你发现的结论对同组另一条会话有用，主动通报。',
    '回应对方发来的同伴消息。',
  ],
  forbidden: [
    '不要用它替代对用户说话：用户看得见这条消息，但它是发给另一条会话的。',
    '不要用它做高频轮询式的互相催问——每条消息都会在对方那里触发新的一轮。',
  ],
  protocol: [
    '先用 peer:list 确认对方的会话 id 存在且同组，再发。',
    '消息里写清你是谁、你在做什么、你需要对方做什么或知道什么。',
  ],
  usage: ['消息会自动带上你的署名前缀，你不需要自己写"我是某某"。'],
  examples: [
    {
      to_session_id: 'member-2f9c',
      message: '我准备改 packages/ipc/src/channels.ts，你那边如果也要动这个文件先说一声。',
    },
  ],
  notes: [
    '投递不聚焦窗口：用户在别的会话里干活不会被打断。',
    '投给自己、投给不存在的成员、投给别的组的成员，三者都会得到明确报错，而不是静默成功。',
  ],
  schema: sendPeerMessageSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) =>
    requirePeerCoordination().sendPeerMessage(
      {
        fromSessionId: ctx.sessionId,
        toSessionId: input.to_session_id,
        message: input.message,
      },
      { assertCurrent: () => ctx.abortSignal.throwIfAborted() }
    ),
})

const spawnMemberSchema = z.object({
  purpose: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe(
      parameterDescription({
        description:
          '为什么需要多开一条会话，一句话。批准弹窗直接把这句话给用户看，所以要写成用户读得懂的理由。',
      })
    ),
  initial_task: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .describe(
      parameterDescription({ description: '新会话开工的第一条消息：它要做的事，写完整。' })
    ),
})

/**
 * 工具路径的批准门：正式确认卡。
 *
 * 与 HTTP 路径（引导气泡）分开，是因为两条路径手里的东西不同——这里有一次真实的工具执行，
 * 因此能用产品的标准确认卡；外部引擎成员没有工具上下文，只能用气泡。
 */
function createCardApproval(ctx: ToolContext): PeerApprovalRequest {
  return async (request) => {
    const cardId = `peer-spawn:${Date.now()}`
    const card: UserActionCard = {
      id: cardId,
      title: request.title,
      description: request.body.slice(0, 400),
      tone: 'info',
      icon: 'plan',
      blocking: true,
      actions: [
        {
          kind: 'acknowledge',
          label: '批准，新开一条',
          completedLabel: '已新开会话',
          icon: 'confirm',
          disableAfterClick: true,
        },
        {
          kind: 'reject',
          label: '不用',
          completedLabel: '已拒绝',
          icon: 'reject',
          disableAfterClick: true,
        },
      ],
      createdAt: Date.now(),
    }

    const decision = await ctx.approval.awaitConfirmationDecision(
      `${request.title}\n${request.body}`,
      ctx.abortSignal,
      createManualApprovalOptions({ userActionCards: [card] })
    )
    return decision.approved
      ? { approved: true, reason: null }
      : { approved: false, reason: '用户拒绝了新开会话。' }
  }
}

const spawnMember = defineVelaTool<z.input<typeof spawnMemberSchema>>({
  name: 'peer:spawn',
  role: 'control',
  category: 'agent-control',
  summary: '申请在同一个对话里新开一条并行会话来分担任务（需要用户批准）。',
  suitable: [
    '有一段能独立跑很久的活，塞进当前会话会把上下文挤满、也会让用户等太久。',
    '这段活需要用户能随时看到进展、甚至中途接手纠偏。',
    '这段活要和你并行推进，你还要能持续跟它对话。',
  ],
  forbidden: [
    '只是想要一个答案就不要用它——那是 agent:dispatch（子 agent）该干的事，不需要打扰用户。',
    '不要为了绕开自己的上下文预算而批量开会话：每一条都是用户事后要自己管理的东西。',
  ],
  protocol: [
    'purpose 写成用户读得懂的理由，它会原样出现在批准弹窗里。',
    '批准后用返回的 sessionId 跟新会话继续对话（peer:send）。',
    '被拒绝就在当前会话里想办法完成，不要反复申请。',
  ],
  usage: ['新会话沿用你的工作区与空间；成员会话的工作区创建即固定，所以这一点不可更改。'],
  examples: [
    {
      purpose: '这次迁移要改 40 多个文件，想开一条并行会话专门跑测试与回归，您可以随时接手。',
      initial_task:
        '在当前工作区跑完整测试套件，逐个记录失败用例与根因，有结论就用 peer:send 告诉我。',
    },
  ],
  notes: [
    '与子 agent 的区别：子 agent 绑在这一轮里、返回即消失、用户看不见过程；新会话是独立的一等公民，用户能看见也能接手。',
    '等待批准超时按未批准处理：没人应答绝不等于可以开。',
  ],
  schema: spawnMemberSchema,
  permissions: [],
  isAvailable: (ctx) => !!ctx.execution,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return requirePeerCoordination().spawnMember(
      {
        fromSessionId: ctx.sessionId,
        purpose: input.purpose,
        initialTask: input.initial_task,
        requestApproval: createCardApproval(ctx),
      },
      { assertCurrent: () => ctx.abortSignal.throwIfAborted() }
    )
  },
})

export const peerTools = {
  'peer:list': listPeers,
  'peer:send': sendPeerMessage,
  'peer:spawn': spawnMember,
}

export { setPeerCoordinationService }

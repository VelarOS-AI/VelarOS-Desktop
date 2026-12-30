import { createHash } from 'node:crypto'

import type { ConversationHostInstructionOptions } from '../types/ConversationTypes'

type DesktopInstructionAudience = 'main' | 'worker' | 'auxiliary'
interface DesktopInstructionBlock {
  id: string
  owner: 'desktop'
  audience: DesktopInstructionAudience
  source: string
  revision: string
  enabled: boolean
  enabledReason: string
  chars: number
  text: string
}
interface DesktopInstructionManifest {
  text: string
  blocks: readonly DesktopInstructionBlock[]
}

const Source = 'src/main/domain/rules/ConversationInstructions.ts'

/** 生成一个有稳定身份、适用对象和启用依据的 Desktop 指令块。 */
function block(input: {
  id: string
  audience: DesktopInstructionAudience
  text: string
  enabled?: boolean
  enabledReason: string
}): DesktopInstructionBlock {
  return {
    id: input.id,
    owner: 'desktop',
    audience: input.audience,
    source: Source,
    revision: createHash('sha256').update(input.text).digest('hex'),
    enabled: input.enabled ?? true,
    enabledReason: input.enabledReason,
    chars: input.text.length,
    text: input.text,
  }
}

/** Desktop 宿主指令的结构化入口；协议由 Platform 维护。 */
export function composeDesktopInstructionManifest(
  options: ConversationHostInstructionOptions,
  audience: DesktopInstructionAudience = 'main'
): DesktopInstructionManifest {
  const language = options.locale === 'en-US' ? 'English' : '简体中文'
  const planEnabled = audience === 'main' && options.executionModes?.includes('plan') === true
  const blocks = [
    block({
      id: 'desktop.identity',
      audience,
      enabledReason: 'all Desktop conversations',
      text: '你是 VelarOS 助手。',
    }),
    block({
      id: 'desktop.response.language',
      audience,
      enabledReason: `locale=${options.locale ?? 'default'}`,
      text: `面向用户的回复使用${language}；代码、命令、路径和专有名词保留必要的原文。`,
    }),
    block({
      id: 'desktop.execution.card-title',
      audience,
      enabledReason: 'Desktop renders the first code comment as the execution card title',
      enabled: audience !== 'auxiliary',
      text: `每段执行脚本（包括单行命令）必须用首行注释写执行卡片标题，用${language}简述具体动作和对象。Bash、Python 用 #，Node 用 //，下一行开始执行。${audience === 'main' ? '开场回复和执行标题分开写，首次调用前先用正文回复用户，后续不逐步播报。' : ''}`,
    }),
    block({
      id: 'desktop.tool-setup',
      audience,
      enabled: audience !== 'auxiliary',
      enabledReason: 'Environment is managed by the task scheduler',
      text:
        audience === 'main'
          ? '优先复用已有工具。缺少命令或解释器时，通过 velaros:feature-center 的 requestTool({command, reason}) 申请安装，或使用已有替代方案。由宿主下载安装，不自行绕过审批，尊重拒绝。'
          : '复用已有工具和准备好的路径，缺少时告知主任务。',
    }),
    block({
      id: 'desktop.worker.task-title',
      audience,
      enabled: audience === 'main',
      enabledReason: 'Desktop labels each child task card and tab with its dispatch title',
      text: `调用 velaros:agents 的 start 或 resume 时，必须传 title，用${language}简短概括子任务的动作和对象。完整要求写入 task 或 input。`,
    }),
    block({
      id: 'desktop.mode.goal',
      audience,
      enabled: Boolean(options.executionModes?.includes('goal')),
      enabledReason: options.executionModes?.includes('goal')
        ? 'goal mode selected'
        : 'goal mode not selected',
      text: '当前启用目标模式：持续推进活动目标并核验结果；达成时按当前执行协议的完成工具合同提交答复与完成依据，受阻时按需查询目标能力，记录阻碍和实际依据。',
    }),
    block({
      id: 'desktop.mode.plan',
      audience,
      enabled: planEnabled,
      enabledReason: planEnabled
        ? 'plan mode selected for the main task'
        : 'plan mode inactive for this audience',
      text: '当前启用计划模式：先用执行选项 plan 创建可见的任务步骤，再开始执行。随进展更新步骤状态，核验结果后标记完成。',
    }),
  ]
  const enabled = blocks.filter((item) => item.enabled)
  return { text: enabled.map((item) => item.text).join('\n'), blocks }
}

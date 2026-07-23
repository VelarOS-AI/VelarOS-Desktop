/**
 * flag_task — 把干活时顺手发现的界外问题沉淀成一张建议任务卡。
 *
 * 工具不打断当前任务：它把发现登记进 {@link FlaggedTaskService} 账本并经
 * notice 通道在会话流里渲染一张卡（`flagged-task` 内容块）。用户「采纳」
 * 后由主进程派独立无头 agent 执行，「忽略」则划掉。主 agent 与子 agent
 * 均可调用（子 agent 顺手发现是本工具的核心场景）。
 *
 * `prompt` 必须自包含——文件路径、证据、要做什么、完成判据全部写清，
 * 保证一个没有本会话任何上下文的新 agent 能直接开工。
 */
import { z } from 'zod'

import type { FlaggedTaskService } from '../../../agent/FlaggedTaskService'
import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import { defineVelaTool } from '../../ToolTypes'

let flaggedTaskService: Nullable<FlaggedTaskService> = null

/** Composition 在服务构建后绑定；未绑定时工具不可用。 */
export function bindFlaggedTaskService(service: FlaggedTaskService): void {
  flaggedTaskService = service
}

const flagTask = defineVelaTool<{
  title: string
  tldr: string
  prompt: string
  files?: string[]
}>({
  name: 'flag_task',
  role: 'control',
  category: 'general',
  summary: '把当前任务边界外的发现登记进项目问题库，用户在 workbench 问题面板决策与批量修复。',
  suitable: [
    '干活路过时撞见与当前任务无关、但有明确证据的真问题（死代码、失效配置、文档过期、缺失校验）。',
    '发现值得修但现在修会让当前改动范围失控（scope creep）的问题。',
  ],
  forbidden: [
    '不要为琐碎到顺手一行就能修的问题发卡——直接在当前任务里修。',
    '不要上报没有证据的低置信度嗅探或风格偏好；每张卡必须有可复核的事实。',
    '不要把当前任务范围内本来就该做的事发成卡——那是你现在的工作。',
    '不要用它执行任何修改——它只沉淀建议，动手与否由用户决定。',
  ],
  protocol: [
    'prompt 必须自包含：一个完全没有本会话上下文的 agent 拿到它就能开工。必须包含：涉及的文件绝对路径、你看到的证据（关键行号/内容）、要做什么、怎么验证算完成。',
    'title 用祈使句短语（如「修复 pages.css 未定义的 CSS 变量」）；tldr 用一两句人话向用户解释发现了什么、为什么值得单独处理。',
    'files 声明修复会涉及的文件路径：问题面板批量修复时据此做并行调度（文件集不相交才并行），尽量给全。',
  ],
  usage: ['传 title、tldr、prompt（必填）与 files（强烈建议）；登记后继续你当前的任务，不要等待用户决策。'],
  examples: [
    {
      title: '修复 pages.css 未定义的 --accent-blue 变量',
      tldr: '样式表有 7 处引用了一个全仓从未定义的 CSS 变量，蓝色强调从未生效。',
      prompt:
        '在 /path/to/repo 中，src/styles/pages.css 有 7 处使用 var(--accent-blue)（如 .subscription-heading p），但该变量在整个仓库都没有定义……（证据、修法选项、验证方式）',
    },
  ],
  notes: [
    '每会话同时未决的建议卡有上限；超限时会被拒绝并提示，届时不要重试，继续当前任务即可。',
  ],
  schema: z
    .object({
      title: z
        .string()
        .describe(
          parameterDescription({
            description: '祈使句短标题，超长会被截断到 80 字符。',
          })
        ),
      tldr: z
        .string()
        .describe(
          parameterDescription({
            description: '给用户看的一两句人话：发现了什么、为什么值得单独处理。',
          })
        ),
      prompt: z
        .string()
        .describe(
          parameterDescription({
            description:
              '自包含任务描述：文件绝对路径 + 证据（关键行号/内容）+ 要做什么 + 完成判据。',
            notes: ['接手的 agent 没有本会话任何上下文，只有这段文字。'],
          })
        ),
      files: z
        .array(z.string())
        .optional()
        .describe(
          parameterDescription({
            description: '修复会涉及的文件路径列表（并行调度依据），最多记录 20 个。',
          })
        ),
    })
    .strip(),
  permissions: [],
  isAvailable: () => !!flaggedTaskService,
  // 非阻塞：发卡后模型继续当前任务，采纳/忽略由用户在卡片上完成。
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const title = input.title.trim().slice(0, 80)
    const tldr = input.tldr.trim().slice(0, 300)
    const prompt = input.prompt.trim()
    // 空输入是 no-op 不是错误（宽容铁律②）。
    if (!title || !prompt) return {
        flagged: false,
        message: 'title 或 prompt 为空，未沉淀建议卡。补全后重试，或直接继续当前任务。',
      }
    if (!flaggedTaskService) return { flagged: false, message: '建议任务服务未就绪，跳过沉淀，继续当前任务。' }
    const files = (input.files ?? [])
      .map((file) => file.trim())
      .filter((file) => !!file)
      .slice(0, 20)
    const outcome = await flaggedTaskService.flag(ctx.sessionId, {
      title,
      tldr: tldr || title,
      prompt,
      files,
    })
    if (!outcome.accepted || !outcome.suggestion) return { flagged: false, message: outcome.reason ?? '建议卡未被接受。' }
    return {
      flagged: true,
      // notice 提取层据此字段名生成 flagged-task 通知，落成会话内只读记录卡。
      flaggedTaskSuggestion: outcome.suggestion,
      message:
        '发现已登记到项目问题库，会话中已留一张记录卡；用户会在 workbench 问题面板决策。继续你当前的任务，不要等待。',
    }
  },
})

export const flagTaskTools = {
  flag_task: flagTask,
}

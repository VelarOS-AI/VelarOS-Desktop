/**
 * 桌宠管家（Vela）专属工具族 —— 管家经 hooks 控制面驱动 VelarOS 本体。
 *
 * 只对管家会话可见（sessionId 以 `pet:` 为前缀），普通聊天/定时任务看不到。
 * 每个工具都是 VelarHookCommandGateway 的薄包装（主进程直调，不走 HTTP）；
 * navigate/guide/config 三类 op 在 gateway 侧有 official/administrator 门控，
 * 普通账号会收到 FEATURE_GATED——工具把它原样透传给模型向用户解释。
 */
import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import type {
  VelarHookCommand,
  VelarHookCommandResult,
  VelarHookNavigatePageId,
} from '@velaros/core/types'

import { searchProductManual } from '../../../pet/ProductManual'
import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import type { ToolContext } from '../../ToolTypes'
import { defineVelaTool } from '../../ToolTypes'

/** 管家 headless 会话的 sessionId 前缀；PetButlerService 与工具可见性共用。 */
export const PetButlerSessionPrefix = 'pet:'

type PetControlInvoke = (command: VelarHookCommand) => Promise<VelarHookCommandResult>

let invokeControl: Nullable<PetControlInvoke> = null

/** Composition 在 hook 命令网关构建后绑定；未绑定时工具返回统一「未接线」结果。 */
export function bindPetButlerControl(invoke: PetControlInvoke): void {
  invokeControl = invoke
}

/** 只在管家自己的 headless 会话里可见。 */
function isPetButlerSession(ctx: ToolContext): boolean {
  return ctx.sessionId.startsWith(PetButlerSessionPrefix)
}

/** 网关结果压平成模型友好结构；失败不抛错，让模型拿到原因向用户解释。 */
async function runControl(command: VelarHookCommand): Promise<Record<string, unknown>> {
  if (!invokeControl) return { success: false, error: '控制面尚未接线，稍后再试。' }
  try {
    const result = await invokeControl(command)
    return {
      success: result.ok,
      status: result.status,
      data: result.data ?? null,
      error: result.error?.message,
    }
  } catch (error) {
    return {
      success: false,
      error: AppError.getMessage(error),
    }
  }
}

const petNavigate = defineVelaTool<{
  page: VelarHookNavigatePageId
  settings_tab?: string
  settings_focus?: string
}>({
  name: 'pet_navigate',
  role: 'execute',
  category: 'general',
  summary: '把 VelarOS 主窗口带到指定页面（聊天/工作台/任务/归档/设置等）并聚焦。',
  suitable: ['用户想去某个页面、想看某个功能入口，或后续讲解需要先到达对应页面。'],
  forbidden: ['不要连续反复导航同一页面。'],
  usage: ['page 传页面 id；page=settings 时可带 settings_tab/settings_focus 深链到具体设置项。'],
  examples: [{ page: 'settings', settings_tab: 'model' }],
  notes: ['普通账号会被门控拒绝（FEATURE_GATED）——把原因告诉用户即可，不要重试。'],
  schema: z.object({
    page: z
      .enum(['chat', 'workbench', 'tasks', 'archive', 'profile', 'token-usage', 'settings'])
      .catch('chat')
      .describe(
        parameterDescription({
          description: '目标页面 id；无法识别的值按 chat 兜底。',
        })
      ),
    settings_tab: z
      .string()
      .optional()
      .describe(parameterDescription({ description: 'page=settings 时的目标设置 tab。' })),
    settings_focus: z
      .string()
      .optional()
      .describe(parameterDescription({ description: 'page=settings 时聚焦的设置项锚点。' })),
  }),
  permissions: [],
  isConcurrencySafe: () => false,
  hideWhenUnavailable: true,
  isAvailable: isPetButlerSession,
  execute: async (input) =>
    JSON.stringify(
      await runControl({
        kind: 'navigate_page',
        source: 'pet-butler',
        page: input.page,
        settingsTab: input.settings_tab,
        settingsFocus: input.settings_focus,
      })
    ),
})

const petSpotlight = defineVelaTool<{
  title: string
  body: string
  anchor_id?: string
}>({
  name: 'pet_spotlight',
  role: 'execute',
  category: 'general',
  summary: '在主窗口弹一个聚光讲解气泡（引导系统），给用户指出并解释某个功能。',
  suitable: ['用户问「某功能在哪/怎么用」，需要在主窗口现场指给用户看。'],
  forbidden: ['不要用它输出长篇内容——气泡是短讲解，正文控制在两三句。'],
  protocol: ['通常先 pet_navigate 到对应页面，再 spotlight 讲解；讲解完在回复里用一句话收尾。'],
  usage: ['title/body 传最终文案；anchor_id 传引导锚点 id（不知道就省略，气泡居中显示）。'],
  examples: [
    { title: '插件市场', body: '第三方能力都从这里装，装完即刻生效。', anchor_id: 'nav-plugins' },
  ],
  notes: ['气泡是一次性的：新 show 会顶掉旧气泡；用户关掉即结束，无需等待应答。'],
  schema: z.object({
    title: z.string().describe(parameterDescription({ description: '气泡标题（最终文案）。' })),
    body: z.string().describe(parameterDescription({ description: '气泡正文，两三句以内。' })),
    anchor_id: z
      .string()
      .optional()
      .describe(
        parameterDescription({ description: '锚点 id（tourAnchors 注册表）；未知锚点自动居中。' })
      ),
  }),
  permissions: [],
  isConcurrencySafe: () => false,
  hideWhenUnavailable: true,
  isAvailable: isPetButlerSession,
  execute: async (input) =>
    JSON.stringify(
      await runControl({
        kind: 'guide_op',
        source: 'pet-butler',
        op: 'show',
        bubble: {
          anchorId: input.anchor_id,
          title: input.title,
          body: input.body,
          showNext: true,
        },
      })
    ),
})

const petAppConfig = defineVelaTool<{
  key: 'chat' | 'system'
  patch?: Record<string, unknown>
}>({
  name: 'pet_app_config',
  role: 'execute',
  category: 'general',
  summary: '读取或修改 VelarOS 配置（chat=模型与对话配置，system=系统配置）。',
  suitable: ['用户问当前用的什么模型/什么配置，或让你替他改配置。'],
  forbidden: ['不要在用户没有明确要求时改配置；改动前先 get 确认现状。'],
  usage: ['只传 key 即为读取；带 patch 即为顶层浅合并写入（嵌套域必须传完整对象）。'],
  examples: [{ key: 'chat' }],
  notes: ['写入走 ConfigService normalizer 兜底；已开窗口不会自动感知 chat 配置变化。'],
  schema: z.object({
    key: z
      .enum(['chat', 'system'])
      .catch('chat')
      .describe(parameterDescription({ description: '配置域；无法识别按 chat 兜底。' })),
    patch: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        parameterDescription({
          description: '顶层浅合并补丁；省略则只读取。嵌套域需传完整对象。',
        })
      ),
  }),
  permissions: [],
  isConcurrencySafe: () => false,
  hideWhenUnavailable: true,
  isAvailable: isPetButlerSession,
  // op 按 patch 有无推断，模型少一个必填分支（缺参给默认铁律）。
  execute: async (input) =>
    JSON.stringify(
      await runControl({
        kind: 'config_op',
        source: 'pet-butler',
        op: input.patch ? 'patch' : 'get',
        key: input.key,
        patch: input.patch,
      })
    ),
})

const petDispatchTask = defineVelaTool<{
  message: string
  workspace_root?: string
}>({
  name: 'pet_dispatch_task',
  role: 'execute',
  category: 'general',
  summary: '把重活派成一个正式会话去跑（写代码、查资料、长任务），主窗口会打开并开始执行。',
  suitable: ['用户要求的事不是一两句话能答完的：写代码、改项目、调研、批量操作。'],
  forbidden: [
    '不要把你自己一句话就能回答的问题派出去。',
    '不要重复派发同一件事——派完就在回复里告诉用户已开工。',
  ],
  protocol: ['message 必须自包含（目标、上下文、完成判据），新会话没有你们的对话历史。'],
  usage: ['message 传完整任务描述；操作某个项目时带 workspace_root（绝对路径）。'],
  examples: [{ message: '调研 Electron 窗口透明穿透方案，输出可行清单与推荐。' }],
  notes: ['派发后主窗口会打开并聚焦到新会话；你不需要跟踪它的进度。'],
  schema: z.object({
    message: z
      .string()
      .describe(
        parameterDescription({ description: '自包含的任务描述；新会话看不到管家对话历史。' })
      ),
    workspace_root: z
      .string()
      .optional()
      .describe(parameterDescription({ description: '目标项目根目录绝对路径（项目类任务）。' })),
  }),
  permissions: [],
  isConcurrencySafe: () => false,
  hideWhenUnavailable: true,
  isAvailable: isPetButlerSession,
  execute: async (input) => {
    const sessionId = `session-pet-${Math.random().toString(36).slice(2, 10)}`
    const result = await runControl({
      kind: 'send_task',
      source: 'pet-butler',
      sessionId,
      message: input.message,
      workspaceRoot: input.workspace_root,
    })
    // 把派发出去的会话 id 一并给模型，便于口头汇报（不需要它跟踪进度）。
    return JSON.stringify({ ...result, dispatched_session_id: sessionId })
  },
})

const petManual = defineVelaTool<{ query?: string }>({
  name: 'pet_manual',
  role: 'inspect',
  category: 'general',
  summary: '查 VelarOS 产品手册：功能是什么、怎么用、入口在哪、可用的导航/聚光参数。',
  suitable: [
    '用户问某功能怎么用、某配置在哪改、软件能不能做某事——先查手册再回答。',
    '准备现场教学前查入口：返回的 location 直接喂 pet_navigate，anchor_id 直接喂 pet_spotlight。',
  ],
  forbidden: ['手册没覆盖的问题不要编造——直接承认不确定，或派 pet_dispatch_task 深查。'],
  usage: ['query 传关键词（功能名/俗称均可）；不传或传空返回全目录索引。'],
  examples: [{ query: '语音输入' }],
  notes: ['手册内容是中文素材；用户用其他语言时，作答与气泡文案由你自行翻译。'],
  schema: z.object({
    query: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '检索关键词；省略/留空 = 返回全部功能目录。',
        })
      ),
  }),
  permissions: [],
  isConcurrencySafe: () => true,
  hideWhenUnavailable: true,
  isAvailable: isPetButlerSession,
  execute: async (input) => {
    const entries = searchProductManual(input.query ?? '')
    return JSON.stringify({
      success: true,
      matched: entries.length,
      entries: entries.map((entry) => ({
        name: entry.name,
        content: entry.content,
        navigate: entry.location ?? null,
        anchor_id: entry.anchorId ?? null,
      })),
      hint: entries.length
        ? 'navigate 字段可直接作为 pet_navigate 参数（page/settingsTab/settingsFocus），anchor_id 直接给 pet_spotlight。'
        : '没有命中条目：换个关键词，或空 query 拿全目录。',
    })
  },
})

/** 桌宠管家工具集；ToolCollections 并入 general 类别。 */
export const petButlerTools = {
  pet_manual: petManual,
  pet_navigate: petNavigate,
  pet_spotlight: petSpotlight,
  pet_app_config: petAppConfig,
  pet_dispatch_task: petDispatchTask,
}

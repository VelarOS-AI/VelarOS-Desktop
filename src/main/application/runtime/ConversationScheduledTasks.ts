import { ConversationInteractionLimits } from '@velaros-ai/host-runtime/ConversationContracts'
/** 定时任务包的宿主端口绑定本轮会话和启用期，写入使用前台用户确认。 */
import type { ScheduledTaskDraft } from '@velaros/ipc'
import type { AppLocale } from '@velaros/ipc/protocol'
import { createCapabilityModule } from '@velaros-ai/velaros'
import { stringifyPretty } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { OperationContext } from '@velaros-ai/velaros/kernel'

import { ScheduledTaskCapability } from '../../domain/rules/ScheduledTaskCapability'
import { ScheduledTaskDraftSchema } from '../../domain/rules/ScheduledTaskDraft'
import type { ScheduledTaskService } from '../services/ScheduledTaskService'

export type ProjectTaskService = Pick<
  ScheduledTaskService,
  'listForProjects' | 'createProjectDraft' | 'pauseForProject'
>

type DraftInput = Omit<ScheduledTaskDraft, 'locale'> & { projectRoot: string }

const prompts = {
  'zh-CN': {
    draft: '将以下定时任务草稿保存到此项目？试跑和开启调度需在桌面定时任务页进行。',
    pause: '暂停以下项目任务的后续调度？正在执行的任务会继续。',
  },
  'en-US': {
    draft:
      'Save this scheduled task draft to the project? Trial it and enable scheduling in Desktop.',
    pause: 'Pause future runs of this project task? A run already in progress will continue.',
  },
}

export function createConversationScheduledTasks(
  service: ProjectTaskService,
  options: {
    sessionId: string
    locale: AppLocale
    signal: AbortSignal
    assertCurrent(): void
    currentProjects(): readonly string[]
    confirm(message: string, signal: AbortSignal): Promise<boolean>
  }
) {
  return createCapabilityModule({
    surface: ScheduledTaskCapability,
    instanceId: options.sessionId,
    context: (call) => {
      call.recordEffect('none')
      if (call.invocation.sessionId !== options.sessionId)
        throw new AppError('PERMISSION', 'Project tasks belong to the active conversation.')
      const signal = AbortSignal.any([call.signal, options.signal])
      const projects = () => {
        signal.throwIfAborted()
        options.assertCurrent()
        return options.currentProjects()
      }
      projects()
      const requireProject = (root: string) => {
        if (!projects().includes(root))
          throw new AppError('PERMISSION', 'This project is unavailable to the conversation.')
      }
      const approve = async (root: string, message: string) => {
        requireProject(root)
        // 确认卡不能截断任务内容，否则用户看到的草稿与即将写入的草稿有差异。
        if (message.length > ConversationInteractionLimits.messageChars)
          throw new AppError(
            'VALIDATION',
            'The task is too long to display for approval. Shorten it or use the desktop task editor.'
          )
        if (!(await options.confirm(message, signal)))
          throw new AppError('PERMISSION', 'The user declined the scheduled task change.')
        requireProject(root)
      }
      return { projects, requireProject, approve, recordEffect: call.recordEffect }
    },
    implementation: {
      list: (call: TaskCall) => service.listForProjects(call.projects),
      createDraft: async ({ projectRoot, ...input }: DraftInput, call: TaskCall) => {
        const draft = ScheduledTaskDraftSchema.parse({ ...input, locale: options.locale })
        const message = `${prompts[options.locale].draft}\n${stringifyPretty({ projectRoot, name: draft.name, prompt: draft.prompt, schedule: draft.schedule })}`
        await call.approve(projectRoot, message)
        const id = await service.createProjectDraft(draft, projectRoot, () => {
          call.requireProject(projectRoot)
          call.recordEffect('unknown')
        })
        call.recordEffect('committed')
        return { id }
      },
      pause: async ({ id }: { id: string }, call: TaskCall) => {
        const task = (await service.listForProjects(call.projects)).find((item) => item.id === id)
        if (!task)
          throw new AppError('NOT_FOUND', 'No matching task is visible in the current projects.')
        const { name, projectRoot } = task
        await call.approve(
          projectRoot,
          `${prompts[options.locale].pause}\n${stringifyPretty({ projectRoot, name, id })}`
        )
        await service.pauseForProject(task, () => {
          call.requireProject(projectRoot)
          call.recordEffect('unknown')
        })
        call.recordEffect('committed')
        return { id, enabled: false }
      },
    },
  })
}

interface TaskCall {
  projects(): readonly string[]
  requireProject(root: string): void
  approve(root: string, message: string): Promise<void>
  recordEffect: OperationContext['recordEffect']
}

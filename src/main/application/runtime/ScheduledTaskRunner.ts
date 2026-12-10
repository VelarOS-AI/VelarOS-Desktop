import type {
  ChatSendRequest,
  ScheduledTask,
  ScheduledTaskDraft,
  ScheduledTaskRun,
  ScheduledTaskWorkflow,
} from '@velaros/ipc'
import { z } from 'zod'

import { createRuntime } from '@velaros-ai/velaros'
import { localContextStorage } from '@velaros-ai/velaros/context/node'
import { AppError } from '@velaros-ai/velaros/core/error'

import type { ConversationConfiguration } from './ConversationConfiguration'
import type { ConversationRuntimeApi } from './ConversationRuntime'

const WorkflowResultSchema = z.object({
  summary: z.string().trim().min(1).max(2000),
  steps: z.array(z.string().trim().min(1).max(1000)).min(1).max(24),
  successCriteria: z.array(z.string().trim().min(1).max(500)).max(12),
  blockedConditions: z.array(z.string().trim().min(1).max(500)).max(12),
  outputContract: z.string().trim().min(1).max(2000),
})

const ScheduledRunInstruction = {
  zh: '当前是定时任务运行。试跑阶段可以观察和回答交互，后续运行无人值守。',
  en: 'This is a scheduled task run. The trial may be supervised, while later runs are unattended.',
}

const UnattendedInstruction = {
  zh: '当前没有用户实时看管。按照已固化工作流执行，不等待用户回答或确认。遇到缺少必要信息、需要人工决策或无法安全判断的情况，停止并报告阻塞原因。',
  en: 'No user is watching this run. Follow the saved workflow without waiting for input or confirmation. Stop and report a blocker when required information, human judgment, or safe execution is unavailable.',
}

/** 使用主任务 ConversationRuntime 执行定时任务，保持工具、能力与工作流注册一致。 */
export async function runScheduledTask(
  runtime: Pick<ConversationRuntimeApi, 'resolve' | 'subscribeRunOutcome'>,
  task: ScheduledTaskDraft & Pick<ScheduledTask, 'workflow'>,
  runId: string,
  signal: AbortSignal,
  trigger: ScheduledTaskRun['trigger']
): Promise<string> {
  const sessionId = `scheduled-task:${runId}`
  const locale = process.env.NODE_ENV === 'development' ? 'zh-CN' : 'en-US'
  const unattended = trigger === 'scheduled' || trigger === 'manual'
  const workflow = task.workflow
  const workflowText = workflow
    ? `\nSaved workflow version ${workflow.version}:\n${workflow.steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}`
    : ''
  const text = [
    ScheduledRunInstruction[locale === 'zh-CN' ? 'zh' : 'en'],
    unattended ? UnattendedInstruction[locale === 'zh-CN' ? 'zh' : 'en'] : '',
    workflowText,
    task.prompt,
  ]
    .filter(Boolean)
    .join('\n\n')
  const outcome = Promise.withResolvers<{
    status: string
    answer: string
    reason: Nullable<string>
  }>()
  const unsubscribe = runtime.subscribeRunOutcome((next) => {
    if (next.sessionId === sessionId) outcome.resolve(next)
  })
  try {
    const request: ChatSendRequest = {
      sessionId,
      locale,
      message: { role: 'user', textBlocks: [text], toolCalls: [] },
    }
    const submission = runtime.resolve(sessionId).submit(request, undefined, signal)
    await submission.accepted
    await submission.completed
    const result = await outcome.promise
    if (result.status !== 'completed' || !result.answer.trim())
      throw new AppError('PROTOCOL', result.reason ?? 'The scheduled task did not complete.')
    return result.answer
  } finally {
    unsubscribe()
  }
}

/** 根据试跑的可见执行历史生成稳定工作流。 */
export async function buildScheduledTaskWorkflow(
  configuration: Pick<ConversationConfiguration, 'configure'>,
  runtime: Pick<ConversationRuntimeApi, 'debugTrace'>,
  task: ScheduledTaskDraft,
  trialRun: ScheduledTaskRun,
  signal: AbortSignal
): Promise<ScheduledTaskWorkflow> {
  const trace = await runtime.debugTrace(`scheduled-task:${trialRun.id}`)
  const history = JSON.stringify(
    trace.turns.map((turn) => ({
      request: turn.message,
      response: turn.response,
      executions: turn.executions.map((execution) => ({
        source: execution.source,
        status: execution.status,
        calls: execution.calls.map((call) => ({
          module: call.module,
          operation: call.operation,
          status: call.status,
          effect: call.effect,
          input: call.input,
          output: call.output,
        })),
      })),
    }))
  ).slice(0, 60_000)
  const prompt = `Create a stable reusable workflow from this successful supervised trial.

Task name: ${task.name}
Task prompt: ${task.prompt}
Execution history: ${history}

Return JSON only with these fields:
{"summary":"...","steps":["..."],"successCriteria":["..."],"blockedConditions":["..."],"outputContract":"..."}

Capture the repeatable actions, tool choices, checks, safe stopping conditions, and expected output. Do not include hidden reasoning or old tool results.`
  const resolved = await configuration.configure(
    {
      sessionId: `scheduled-task:${trialRun.id}:workflow`,
      message: { role: 'user', textBlocks: [prompt], toolCalls: [] },
    },
    signal
  )
  if (!('model' in resolved))
    throw new AppError('UNAVAILABLE', 'A text model is required to save the workflow.')
  const storage = localContextStorage({ path: ':memory:' })
  try {
    const workflowRuntime = await createRuntime({
      binding: { executionIdentity: 'desktop-user', authorizationScope: 'scheduled-workflow-v1' },
      model: resolved.model,
      storage,
      promptLanguage: process.env.NODE_ENV === 'development' ? 'zh' : 'en',
      protocol: { allowed: ['done'], transport: resolved.toolProtocol },
      moduleAccess: () => false,
      context: { maintenance: false },
      limits: { turns: 2, timeoutMs: 120_000 },
      runner: {
        async run() {
          throw new AppError('FORBIDDEN', 'Workflow synthesis cannot execute tools.')
        },
      },
    })
    try {
      const session = await workflowRuntime.openSession(`scheduled-task:${trialRun.id}:workflow`)
      let answer = ''
      for await (const event of session.submit(prompt, signal)) {
        if (event.type === 'accepted') answer = event.text
        if (event.type === 'error') throw new AppError('PROTOCOL', event.message)
      }
      const parsed = parseWorkflowResult(answer)
      return {
        ...parsed,
        version: 1,
        sourceTrialRunId: trialRun.id,
        generatedAt: Date.now(),
      }
    } finally {
      await workflowRuntime.close()
    }
  } finally {
    await storage.close()
  }
}

function parseWorkflowResult(
  text: string
): Omit<ScheduledTaskWorkflow, 'version' | 'sourceTrialRunId' | 'generatedAt'> {
  const json = text.match(/\{[\s\S]*\}/u)?.[0]
  if (!json) throw new AppError('PROTOCOL', 'The workflow synthesis did not return JSON.')
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch (error) {
    throw new AppError('PROTOCOL', 'The workflow synthesis returned malformed JSON.', error)
  }
  const result = WorkflowResultSchema.safeParse(value)
  if (!result.success)
    throw new AppError('PROTOCOL', 'The workflow synthesis returned an invalid workflow.')
  return result.data
}

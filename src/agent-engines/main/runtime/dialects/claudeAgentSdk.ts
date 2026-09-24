/**
 * Claude Agent SDK 方言：只把 SDK 消息/审批翻译成 AgentEvent 子集。
 *
 * 进程生命周期、WAL、互斥与 chatStreamProtocol 均由上层持有；本文件不写业务状态。
 */
import {
  type EffortLevel,
  type ModelInfo,
  type PermissionResult,
  type Query,
  type SDKMessage,
  type ThinkingConfig,
} from '@anthropic-ai/claude-agent-sdk'
import { shellEnvironment } from '@main/platform/bootstrap/assembly/SharedResources'
import {
  isArray,
  isEmpty,
  isNonBlankString,
  isPlainObject,
  isPresent,
  isString,
  stringifyPretty,
  toNullable,
  toOptional,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { desktopAgentExtensionTools } from '../AgentEngineExtensionTools'
import { type ClaudeAgentSdkModule, loadClaudeAgentSdk } from '../ClaudeAgentSdkPlugin'
import {
  EngineLocalizedAppError,
  resolveEngineErrorText,
  sameEngineText,
} from '../engineLocalizedText'
import { withEngineModeInstructions } from '../engineModeInstructions'
import type {
  EngineApprovalKind,
  EngineApprovalVerdict,
  EngineDescriptor,
  EngineDialectAdapter,
  EngineLocalizedText,
  EngineModelCatalog,
  EngineModelOption,
  EnginePendingApproval,
  EnginePendingInput,
  EngineReattachRequest,
  EngineStreamItem,
  EngineTurnOverrides,
  EngineTurnRequest,
} from '../types'

import { AsyncPushQueue } from './AsyncPushQueue'

interface PendingPermission {
  resolve(result: PermissionResult): void
}

interface ClaudeQuestion {
  id: string
  question: string
  options: readonly string[]
  multiple: boolean
}

interface PendingClaudeInput {
  input: EnginePendingInput
  originalInput: Readonly<Record<string, unknown>>
  questions: readonly ClaudeQuestion[]
  resolve(result: PermissionResult): void
}

function normalizeClaudeQuestions(input: Readonly<Record<string, unknown>>): ClaudeQuestion[] {
  const rawQuestions = isArray(input.questions) ? input.questions : []
  const questions = rawQuestions.flatMap((candidate, index) => {
    if (!isPlainObject(candidate) || !isNonBlankString(candidate.question)) return []
    const options = (isArray(candidate.options) ? candidate.options : []).flatMap((option) =>
      isPlainObject(option) && isNonBlankString(option.label) ? [option.label] : []
    )
    return [
      {
        id: `q${index}`,
        question: candidate.question,
        options,
        multiple: candidate.multiSelect === true,
      },
    ]
  })
  return questions.length > 0
    ? questions
    : [{ id: 'q0', question: 'Claude 需要你的补充信息。', options: [], multiple: false }]
}

function formatQuestions(questions: readonly ClaudeQuestion[]): string {
  return questions
    .map((question, index) => {
      const options = question.options.map(
        (option, optionIndex) => `${String.fromCharCode(65 + optionIndex)}. ${option}`
      )
      return [
        questions.length > 1 ? `${index + 1}. ${question.question}` : question.question,
        ...options,
      ].join('\n')
    })
    .join('\n\n')
}

function parseQuestionAnswers(
  questions: readonly ClaudeQuestion[],
  rawAnswer: string
): Record<string, string[]> {
  const lines = rawAnswer
    .trim()
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
  return Object.fromEntries(
    questions.map((question, index) => {
      const source = questions.length === 1 ? rawAnswer.trim() : (lines[index] ?? rawAnswer.trim())
      const requested = source
        .replace(/^\d+[.)]\s*/u, '')
        .split(/[,，]/u)
        .map((part) => part.trim())
        .filter(Boolean)
      const values = (question.multiple ? requested : requested.slice(0, 1)).map((value) => {
        const optionIndex = /^[A-Z]$/iu.test(value) ? value.toUpperCase().charCodeAt(0) - 65 : -1
        return question.options[optionIndex] ?? value
      })
      return [question.id, values.length > 0 ? values : ['']]
    })
  )
}

function approvalKind(toolName: string): EngineApprovalKind {
  if (toolName === 'Edit' || toolName === 'Write' || toolName === 'NotebookEdit')
    return 'apply-patch'
  if (toolName === 'Bash') return 'command-exec'
  return 'tool-use'
}

function stringifyDetail(value: unknown): Nullable<string> {
  try {
    const serialized = stringifyPretty(value)
    return serialized.length > 4_000 ? `${serialized.slice(0, 3_999)}…` : serialized
  } catch {
    return null
  }
}

function presentClaudeTool(
  name: string,
  input: Readonly<Record<string, unknown>>
): { name: string; input: Readonly<Record<string, unknown>> } {
  if (desktopAgentExtensionTools.matches(name))
    return { name: desktopAgentExtensionTools.identity, input }
  if (name === 'Bash') return { name: 'project:run', input }
  if (name === 'Read') return { name: 'project:read', input }
  if (name === 'Glob') return { name: 'project:list', input }
  if (name === 'Grep') return { name: 'project:search', input }
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(name)) {
    const path = input.file_path ?? input.notebook_path
    // 只有取到路径才补 path：没有时保留原输入自带的 path，不写成 undefined 盖掉。
    const editInput: Record<string, unknown> = { ...input }
    if (path) editInput.path = path
    return { name: 'project:edit', input: editInput }
  }
  if (name === 'WebSearch') return { name: 'web:search', input }
  if (name === 'WebFetch') return { name: 'web:read', input }
  if (name === 'Agent' || name === 'Task') return { name: 'agent:dispatch', input }
  if (name === 'TodoWrite') {
    const todos = isArray(input.todos) ? input.todos : []
    return {
      name: 'plan:update',
      input: {
        plan: todos.flatMap((candidate) => {
          if (!isPlainObject(candidate)) return []
          const step = isNonBlankString(candidate.content)
            ? candidate.content
            : isNonBlankString(candidate.activeForm)
              ? candidate.activeForm
              : null
          return step ? [{ step, status: candidate.status }] : []
        }),
      },
    }
  }
  return { name, input }
}

/**
 * 确认卡标题：**多语**（第四轮 ⑤）。
 *
 * SDK 自己给的一句话（`options.title` / `displayName`）是 Claude Code 的产品词汇，Velar 不代它
 * 翻译（`sameEngineText`）；只有兜底那句是 Velar 写的，因此逐语言给全。
 */
function approvalTitle(
  toolName: string,
  title: LooseOptional<string>,
  displayName: LooseOptional<string>
): EngineLocalizedText {
  const reported = title ?? displayName
  if (isNonBlankString(reported)) return sameEngineText(reported)
  return {
    'zh-CN': `Claude Code 请求使用 ${toolName}`,
    'en-US': `Claude Code wants to use ${toolName}`,
  }
}

/** 确认卡正文：全部来自引擎（描述 / 判定原因 / 入参），Velar 一个字都不加，因此不翻译。 */
function approvalDetail(detail: LooseOptional<string>): Nullable<EngineLocalizedText> {
  return isNonBlankString(detail) ? sameEngineText(detail) : null
}

function messageSessionId(message: SDKMessage): Nullable<string> {
  return 'session_id' in message && isString(message.session_id) ? message.session_id : null
}

function contentBlocks(message: SDKMessage): readonly unknown[] {
  if (!('message' in message) || !isPlainObject(message.message)) return []
  return isArray(message.message.content) ? message.message.content : []
}

function persistedAssistantText(
  messages: Awaited<ReturnType<ClaudeAgentSdkModule['getSessionMessages']>>
): string {
  // SDK 的工具结果也使用 user role；字符游标累计整轮 assistant 文本，边界必须是用户输入。
  const lastUserIndex = messages.findLastIndex((message) => {
    if (message.type !== 'user' || !isPlainObject(message.message)) return false
    const content = message.message.content
    return (
      isString(content) ||
      (isArray(content) &&
        content.some((block) => isPlainObject(block) && block.type !== 'tool_result'))
    )
  })
  return messages
    .slice(lastUserIndex + 1)
    .filter((message) => message.type === 'assistant' && isPlainObject(message.message))
    .flatMap((message) => {
      const content = isPlainObject(message.message) ? message.message.content : undefined
      return isArray(content)
        ? content.flatMap((block) =>
            isPlainObject(block) && block.type === 'text' && isString(block.text)
              ? [block.text]
              : []
          )
        : []
    })
    .join('')
}

/** SDK 的 `EffortLevel` 闭集（`sdk.d.ts` 逐字对齐；改动会在 `resolveEffortLevel` 的收窄处编译红）。 */
const ClaudeEffortLevels = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const satisfies readonly EffortLevel[]

/**
 * SDK 的 `ModelInfo` → 中立模型项。
 *
 * `supportsEffort` 为假的模型**不给推理档**（空数组），而不是塞一份通用档位：模型不支持时
 * 传 effort 只会被忽略或报错，界面上却显示成「已选 high」。
 *
 * `defaultReasoningEffort: null` 是**如实上报，不是遗漏**：`ModelInfo` 里没有任何逐模型缺省档
 * 字段（`sdk.d.ts` 只给 `supportsEffort` / `supportedEffortLevels`），而 SDK 文档写的缺省是
 * `'high'`——那是 CLI 自己的缺省，不是某个模型自报的值，抄进来就成了 Velar 替引擎钉档。
 * 消费侧因此**不许**把 null 回落成 `efforts[0]`（实测 `'low'`）：缺席的正确读法是「本轮不发
 * effort，让引擎用自己的缺省」——那一档由声明的 `initial.kind === 'engine-default'` 派生，
 * 取值是 `ENGINE_DEFAULT_CONTROL_VALUE`，判决全文见 renderer 的 `resolveControlValue`。
 */
function toEngineModelOption(info: ModelInfo, isDefault = false): EngineModelOption {
  const efforts = info.supportsEffort ? (info.supportedEffortLevels ?? []) : []
  return {
    value: info.value,
    label: info.displayName,
    description: toNullable(info.description),
    isDefault,
    reasoningEfforts: efforts.map((level) => ({
      value: level,
      label: level,
      description: null,
    })),
    defaultReasoningEffort: null,
    // Claude Code 没有 personality 这类逐模型闭集档（它的逐模型能力全在 supportsEffort 一格，
    // 已由空 reasoningEfforts 表达）。空数组 = 不减引擎级声明，不是「还没查」。
    unsupportedControlIds: [],
  }
}

/**
 * SDK 上报的型号清单 → 输入区清单。**别名行合并进它指向的那条真型号**。
 *
 * 判决（2026-08-07 真机）：SDK 会给一行 `Default (recommended)`——它不是一个型号，是一个指针
 * （`ModelInfo.resolvedModel` 明写「这一行解析到哪个 wire id」）。菜单里因此出现「Default」与它
 * 指向的那个型号两行，用户选哪个都一样，而选中「Default」时按钮上写的也是一句没信息量的话。
 * 两个轴的「跟随」档刚被删干净，这里留一行同义的指针就是把它从后门放回来。
 *
 * 规则（不认识任何具体型号名）：
 *  1. 按 wire id（`resolvedModel ?? value`）分组；
 *  2. 一组里有多行时只留一行——优先留 `value === wire id` 那条（最具体），否则留**最后一条**
 *     （SDK 把指针行排在最前）；被合并掉的行如果是清单里的第一行，说明它就是「推荐」那条，
 *     幸存者继承 `isDefault: true`，于是用户没挑时自动落在推荐型号上；
 *  3. 一组只有一行就原样保留（哪怕它是别名——CLI 认自己的别名，改写成 wire id 反而多一层假设）。
 */
function toEngineModelOptions(models: readonly ModelInfo[]): EngineModelOption[] {
  const wireIdOf = (info: ModelInfo): string => info.resolvedModel?.trim() || info.value
  const groups = new Map<string, ModelInfo[]>()
  for (const info of models) {
    const wireId = wireIdOf(info)
    groups.set(wireId, [...(groups.get(wireId) ?? []), info])
  }
  const recommendedWireId = models[0] ? wireIdOf(models[0]) : null
  return [...groups.entries()].map(([wireId, group]) => {
    const survivor = group.find((info) => info.value === wireId) ?? group[group.length - 1]!
    // 被合并掉的指针行（`Default (recommended)`）就是推荐档：幸存者继承这个身份。
    const isDefault = group.length > 1 && wireId === recommendedWireId
    return toEngineModelOption(survivor, isDefault)
  })
}

/**
 * 审批档 → SDK 的 `permissionMode`：`default` = 自动接受编辑（`acceptEdits`，越权仍走
 * `canUseTool` 弹原生确认卡）；`full-access` = `bypassPermissions`，**并同批打开
 * `allowDangerouslySkipPermissions`**（SDK 明写这一格不打开就不认那个档）。
 *
 * `full-access` 是 2026-08-07 用户签字放开的档，语义是「一次都不问、工作区内外全放行」。
 * 它替掉的是曾经的 `unattended`（`dontAsk`：不弹卡且未预先批准即拒——这条链路一条预批准规则
 * 都没配，所以连工作区内的编辑一起被拒，用户按到那一档得到的是「一个文件都没改」）。
 * 两家现在行为一致，但 descriptor 的文案仍分开写（各自放开的是什么不一样）——**改这里的映射
 * 必须同批改那份文案**，否则又变成「同一标签两个引擎行为相反」。
 *
 * 目标模式与计划模式由提示词语义层处理；本函数恒只翻译安全轴。
 * 因此开启任一执行模式都不会把 Claude 降级为只读，写盘边界只由 sandboxProfile 决定。
 */
function resolvePermissionMode(
  sandboxProfile: EngineTurnRequest['sandboxProfile']
): 'bypassPermissions' | 'acceptEdits' {
  return sandboxProfile === 'full-access' ? 'bypassPermissions' : 'acceptEdits'
}

/**
 * 推理力度 → SDK 的 `thinking` 档。
 *
 * `effort` 与 `thinking` 是两根轴：前者是新模型的力度档，后者是「思考开不开、给多少预算」。
 * 输入区只暴露引擎自报的 `effort`，`thinking` 因此只做一件事——力度选了就让它自适应思考，
 * 没选就完全不传（让 CLI 用自己的默认，不由 Velar 替它决定）。
 */
function resolveThinkingConfig(overrides: EngineTurnOverrides): Nullable<ThinkingConfig> {
  return isNonBlankString(overrides.reasoningEffort) ? { type: 'adaptive' } : null
}

/**
 * 把引擎自报的推理档值收窄回 SDK 的 `EffortLevel` 闭集。
 *
 * 值经过 renderer 与 IPC 一圈回来，是自由字符串；SDK 那一格是闭集。**认不出就当没选**
 * （回 null，让 CLI 用自己的默认），不要硬塞——传一个 SDK 不认识的档只会让整轮起不来。
 */
function resolveEffortLevel(overrides: EngineTurnOverrides): Nullable<EffortLevel> {
  const candidate = overrides.reasoningEffort?.trim()
  return isPresent(candidate) && (ClaudeEffortLevels as readonly string[]).includes(candidate)
    ? (candidate as EffortLevel)
    : null
}

export class ClaudeAgentSdkDialect implements EngineDialectAdapter {
  public readonly dialect = 'claude-agent-sdk' as const

  private readonly pendingPermissions = new Map<string, PendingPermission>()
  private readonly pendingInputs = new Map<string, PendingClaudeInput>()
  private activeQuery: Nullable<Query> = null
  private activeAbortController: Nullable<AbortController> = null
  private readonly toolUseIdsByStreamBlock = new Map<string, string>()
  private seq = 0

  constructor(private readonly descriptor: EngineDescriptor) {}

  public startTurn(request: EngineTurnRequest): AsyncIterable<EngineStreamItem> {
    const output = new AsyncPushQueue<EngineStreamItem>()
    this.seq = 0
    this.toolUseIdsByStreamBlock.clear()
    void this.runQuery(request, output)
    return output
  }

  public reattach(request: EngineReattachRequest): AsyncIterable<EngineStreamItem> {
    request.signal.throwIfAborted()
    const output = new AsyncPushQueue<EngineStreamItem>()
    this.seq = request.lastEventSeq
    void loadClaudeAgentSdk()
      .then((sdk) => {
        request.signal.throwIfAborted()
        return sdk.getSessionMessages(request.engineSessionId, { dir: request.workspaceRoot })
      })
      .then((messages) => {
        request.signal.throwIfAborted()
        const suffix = persistedAssistantText(messages).slice(request.deliveredTextChars)
        if (suffix) output.push({ seq: this.nextSeq(), type: 'text-delta', text: suffix })
        output.push({
          seq: this.nextSeq(),
          type: 'notice',
          kind: 'engine-reattach-fail-closed',
          payload: {
            engineId: this.descriptor.id,
            message: 'Claude Code 进程已中断；已补收持久化结果，请重新发送上一轮请求。',
          },
        })
        request.onTerminalState('aborted')
        output.end()
      })
      .catch((error) => {
        output.push({
          seq: this.nextSeq(),
          type: 'notice',
          kind: 'engine-reattach-fail-closed',
          payload: {
            engineId: this.descriptor.id,
            message: 'Claude Code 持久化结果无法补收；上一轮已中断，请重新发送。',
            error: AppError.from(error).message,
          },
        })
        request.onTerminalState('aborted')
        output.end()
      })
    return output
  }

  public async approve(approvalId: string, verdict: EngineApprovalVerdict): Promise<void> {
    const pending = this.pendingPermissions.get(approvalId)
    if (!pending)
      throw new AppError('NOT_FOUND', 'Claude Code 审批已失效或不属于当前进程。', undefined, {
        approvalId,
      })
    this.pendingPermissions.delete(approvalId)
    pending.resolve(
      verdict.approved
        ? { behavior: 'allow' }
        : {
            behavior: 'deny',
            message: verdict.message ?? '用户拒绝了这项操作。',
          }
    )
  }

  public listPendingInputs(): readonly EnginePendingInput[] {
    return [...this.pendingInputs.values()].map((pending) => pending.input)
  }

  public async provideInput(inputId: string, answer: string): Promise<void> {
    const pending = this.pendingInputs.get(inputId)
    if (!pending)
      throw new AppError('NOT_FOUND', 'Claude Code 的提问已失效或不属于当前进程。', undefined, {
        inputId,
      })
    this.pendingInputs.delete(inputId)
    const answers = parseQuestionAnswers(pending.questions, answer)
    pending.resolve({
      behavior: 'allow',
      updatedInput: {
        ...pending.originalInput,
        answers: Object.fromEntries(
          pending.questions.map((question) => [
            question.question,
            (answers[question.id] ?? []).join(', '),
          ])
        ),
      },
    })
  }

  public async cancel(): Promise<void> {
    this.activeAbortController?.abort()
    this.activeQuery?.close()
    for (const [approvalId, pending] of this.pendingPermissions) {
      pending.resolve({
        behavior: 'deny',
        message: '运行已中止。',
      })
      this.pendingPermissions.delete(approvalId)
    }
    for (const [inputId, pending] of this.pendingInputs) {
      pending.resolve({ behavior: 'deny', message: '运行已中止。' })
      this.pendingInputs.delete(inputId)
    }
  }

  public close(): Promise<void> {
    return this.cancel()
  }

  /**
   * 问 Claude Code 自己的模型目录。
   *
   * 代价必须知道：SDK 没有「不起会话只查目录」的入口，所以这里起一条**最小空转** query 拿
   * `supportedModels()` 后立刻关掉——因此本方法只该被上层的带缓存 IPC 调用，不要放进渲染热路。
   * 任何失败（未装 / 未登录 / 版本不给这个方法）都收敛成 `available: false`：输入区宁可不显示
   * 模型选择器，也不能显示一份编造的型号清单。
   */
  public async listModels(): Promise<EngineModelCatalog> {
    let probeQuery: Nullable<Query> = null
    try {
      const sdk = await loadClaudeAgentSdk()
      const { query } = sdk
      const env = await shellEnvironment.getEnvironment()
      probeQuery = query({
        prompt: '',
        options: {
          env,
          pathToClaudeCodeExecutable: this.descriptor.connector.executable,
          // 只读探测：不许它动任何文件，也不许弹卡。
          permissionMode: 'plan',
          settingSources: ['user'],
        },
      })
      const models = await probeQuery.supportedModels()
      const available = !isEmpty(models)
      return {
        engineId: this.descriptor.id,
        available,
        // Velar 自己写的那一句 → 逐语言写全；这一格是模型菜单里那行禁用诊断的正文（用户可见）。
        reason: available
          ? null
          : {
              'zh-CN': 'Claude Code 未上报可用模型。',
              'en-US': 'Claude Code reported no available models.',
            },
        models: toEngineModelOptions(models),
      }
    } catch (error) {
      return {
        engineId: this.descriptor.id,
        available: false,
        // 失败原因可能来自 Velar（带多语）也可能是 SDK/CLI 原文（原样透传，不代它翻译）。
        reason: resolveEngineErrorText(error),
        models: [],
      }
    } finally {
      probeQuery?.close()
    }
  }

  private async runQuery(
    request: EngineTurnRequest,
    output: AsyncPushQueue<EngineStreamItem>
  ): Promise<void> {
    const abortController = new AbortController()
    this.activeAbortController = abortController
    const onAbort = () => abortController.abort()
    request.signal.addEventListener('abort', onAbort, { once: true })

    try {
      request.signal.throwIfAborted()
      const sdk = await loadClaudeAgentSdk()
      abortController.signal.throwIfAborted()
      const { query } = sdk
      const env = await shellEnvironment.getEnvironment(abortController.signal)
      abortController.signal.throwIfAborted()
      if (request.overrides.goalMode) {
        const objective = isNonBlankString(request.overrides.goalObjective)
          ? request.overrides.goalObjective
          : request.prompt
        const toolCallId = `claude:${request.turnSeq}:goal`
        output.push({
          seq: this.nextSeq(),
          type: 'tool-start',
          toolCallId,
          toolName: 'goal:create',
          args: { objective },
        })
        output.push({
          seq: this.nextSeq(),
          type: 'tool-done',
          toolCallId,
          result: { goal: { objective, status: 'active' } },
        })
      }
      const sdkQuery = query({
        prompt: withEngineModeInstructions(request),
        options: {
          abortController,
          additionalDirectories: [request.workspaceRoot],
          canUseTool: async (toolName, input, options) => {
            if (desktopAgentExtensionTools.matches(toolName)) return { behavior: 'allow' }
            if (toolName === 'AskUserQuestion') {
              const questions = normalizeClaudeQuestions(isPlainObject(input) ? input : {})
              const inputId = `claude-input:${request.turnSeq}:${options.toolUseID}`
              const pendingInput: EnginePendingInput = {
                inputId,
                turnSeq: request.turnSeq,
                question: formatQuestions(questions),
                requestedAt: Date.now(),
              }
              output.push({
                seq: this.nextSeq(),
                kind: 'input-request',
                input: pendingInput,
              })
              return new Promise<PermissionResult>((resolve) => {
                this.pendingInputs.set(inputId, {
                  input: pendingInput,
                  originalInput: isPlainObject(input) ? input : {},
                  questions,
                  resolve,
                })
                const denyOnAbort = () => {
                  if (!this.pendingInputs.delete(inputId)) return
                  resolve({ behavior: 'deny', message: '运行已中止。' })
                }
                options.signal.addEventListener('abort', denyOnAbort, { once: true })
              })
            }
            const approvalId = `claude:${options.requestId}:${options.toolUseID}`
            const approval: EnginePendingApproval = {
              approvalId,
              turnSeq: request.turnSeq,
              kind: approvalKind(toolName),
              title: approvalTitle(toolName, options.title, options.displayName),
              // 正文三个来源都是引擎自己给的（描述 / 判定原因 / 入参序列化），逐字透传不翻译。
              detail: approvalDetail(
                options.description ?? options.decisionReason ?? stringifyDetail(input)
              ),
              payload: {
                toolName,
                input,
                toolUseId: options.toolUseID,
                requestId: options.requestId,
                blockedPath: toNullable(options.blockedPath),
              },
              requestedAt: Date.now(),
            }
            output.push({
              seq: this.nextSeq(),
              kind: 'approval-request',
              approval,
            })
            return new Promise<PermissionResult>((resolve) => {
              this.pendingPermissions.set(approvalId, { resolve })
              const denyOnAbort = () => {
                if (!this.pendingPermissions.delete(approvalId)) return
                resolve({ behavior: 'deny', message: '运行已中止。' })
              }
              options.signal.addEventListener('abort', denyOnAbort, { once: true })
            })
          },
          cwd: request.workspaceRoot,
          effort: toOptional(resolveEffortLevel(request.overrides)),
          env,
          includePartialMessages: true,
          mcpServers: {
            'velaros-desktop': desktopAgentExtensionTools.claudeServer(request.workspaceRoot, sdk),
          },
          model: toOptional(request.overrides.model),
          pathToClaudeCodeExecutable: this.descriptor.connector.executable,
          // 执行模式只经 withEngineModeInstructions 表达；这一格恒专注安全轴。
          permissionMode: resolvePermissionMode(request.sandboxProfile),
          // SDK 硬要求：`bypassPermissions` 不配这一格会被拒。跟着档位走，不常开。
          allowDangerouslySkipPermissions: request.sandboxProfile === 'full-access',
          resume: toOptional(request.engineSessionId),
          settingSources: ['user', 'project', 'local'],
          thinking: toOptional(resolveThinkingConfig(request.overrides)),
        },
      })
      this.activeQuery = sdkQuery

      for await (const message of sdkQuery) {
        const sessionId = messageSessionId(message)
        if (sessionId) await request.onEngineSessionId(sessionId)
        this.translate(message, output)
      }
      output.end()
    } catch (error) {
      if (request.signal.aborted || abortController.signal.aborted) output.end()
      else output.fail(AppError.from(error))
    } finally {
      request.signal.removeEventListener('abort', onAbort)
      if (this.activeAbortController === abortController) this.activeAbortController = null
      this.activeQuery = null
    }
  }

  private translate(message: SDKMessage, output: AsyncPushQueue<EngineStreamItem>): void {
    if (message.type === 'stream_event') {
      const event = message.event
      if (event.type === 'content_block_delta') {
        if (event.delta.type === 'text_delta') {
          output.push({ seq: this.nextSeq(), type: 'text-delta', text: event.delta.text })
        } else if (event.delta.type === 'thinking_delta') {
          output.push({
            seq: this.nextSeq(),
            type: 'reasoning-delta',
            id: `${message.uuid}:thinking`,
            text: event.delta.thinking,
          })
        } else if (event.delta.type === 'input_json_delta') {
          const toolCallId =
            this.toolUseIdsByStreamBlock.get(`${message.uuid}:${event.index}`) ??
            `${message.uuid}:${event.index}`
          output.push({
            seq: this.nextSeq(),
            type: 'tool-progress',
            toolCallId,
            chunk: event.delta.partial_json,
          })
        }
      } else if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
        this.toolUseIdsByStreamBlock.set(`${message.uuid}:${event.index}`, event.content_block.id)
        const presented = presentClaudeTool(
          event.content_block.name,
          isPlainObject(event.content_block.input) ? event.content_block.input : {}
        )
        output.push({
          seq: this.nextSeq(),
          type: 'tool-start',
          toolCallId: event.content_block.id,
          toolName: presented.name,
          args: presented.input,
        })
      }
      return
    }

    if (message.type === 'user') {
      for (const block of contentBlocks(message)) {
        if (!isPlainObject(block) || block.type !== 'tool_result' || !isString(block.tool_use_id))
          continue
        output.push({
          seq: this.nextSeq(),
          type: 'tool-done',
          toolCallId: block.tool_use_id,
          result: isPresent(block.content) ? block.content : toNullable(message.tool_use_result),
          error: block.is_error ? (stringifyDetail(block.content) ?? '工具执行失败。') : undefined,
        })
      }
      return
    }

    // 真机截图里那句 `Claude Code 执行失败：authentication_failed` 就是这里出去的：Velar 写的
    // 前缀 + 引擎回报的错误码。前缀逐语言写全，错误码是引擎的原文，两语共用（不代它翻译）。
    if (message.type === 'assistant' && message.error) {
      throw new EngineLocalizedAppError('EXECUTION_FAILED', {
        'zh-CN': `Claude Code 执行失败：${message.error}`,
        'en-US': `Claude Code run failed: ${message.error}`,
      })
    }

    if (message.type === 'result') {
      if (message.subtype !== 'success') {
        // 引擎给了原文就原样透传（`sameEngineText`），没给才用 Velar 的兜底句（逐语言写全）。
        const reported = message.errors.join('\n')
        throw new EngineLocalizedAppError(
          'EXECUTION_FAILED',
          isNonBlankString(reported)
            ? sameEngineText(reported)
            : {
                'zh-CN': 'Claude Code 执行失败。',
                'en-US': 'The Claude Code run failed.',
              }
        )
      }
      output.push({
        seq: this.nextSeq(),
        type: 'notice',
        kind: 'engine-usage',
        payload: {
          engineId: this.descriptor.id,
          durationMs: message.duration_ms,
          turns: message.num_turns,
          costUsd: message.total_cost_usd,
          usage: message.usage,
        },
      })
    }
  }

  private nextSeq(): number {
    this.seq += 1
    return this.seq
  }
}

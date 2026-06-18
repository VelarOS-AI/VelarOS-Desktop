import type { ToolSet } from 'ai'

import { AiSdkModelRequestTransport } from './AiSdkModelRequestTransport'
import type {
  ModelRequestGenerateText,
  ModelRequestLanguageModel,
  ModelRequestObjectInput,
  ModelRequestOpenStreamInput,
  ModelRequestStreamText,
  ModelRequestStreamTextInput,
  ModelRequestStreamTextInputToString,
  ModelRequestStreamTextResult,
  ModelRequestTextInput,
  ModelRequestTransport,
} from './ModelRequestTypes'

interface ModelRequestServiceOptions {
  transport?: ModelRequestTransport
  generateText?: ModelRequestGenerateText
  streamText?: ModelRequestStreamText
}

interface ObjectAuxiliaryRequest<TOutput> {
  model: ModelRequestLanguageModel
  prompt: string
  schema: unknown
  schemaName: string
  schemaDescription: string
  maxRetries?: ModelRequestObjectInput<TOutput>['maxRetries']
  abortSignal?: ModelRequestObjectInput<TOutput>['abortSignal']
  mapOutput?: (output: unknown) => TOutput
}

interface TextStreamAuxiliaryRequest {
  model: ModelRequestStreamTextInput['model']
  maxRetries?: ModelRequestStreamTextInput['maxRetries']
  abortSignal?: ModelRequestStreamTextInput['abortSignal']
  onError?: ModelRequestStreamTextInput['onError']
  stopWhen?: (text: string) => boolean
}

interface TranslateThinkingTextRequest extends TextStreamAuxiliaryRequest {
  sourceText: string
  targetLanguage: string
}

interface GenerateGitCommitMessageRequest extends TextStreamAuxiliaryRequest {
  prompt: string
  locale: string
}

interface ContextSemanticSummaryRequest {
  model: ModelRequestLanguageModel
  system: string
  prompt: string
  abortSignal?: ModelRequestTextInput['abortSignal']
  maxOutputTokens?: ModelRequestTextInput['maxOutputTokens']
}

/**
 * 后端模型请求服务。
 *
 * main 和 agent-runtime 像调用内部接口一样提交 endpoint 化请求；本服务负责把请求
 * 转成 transport envelope、统一收集响应。底层 AI SDK 适配只存在于 transport 层。
 */
class ModelRequestService {
  private readonly transport: ModelRequestTransport

  constructor(options: ModelRequestServiceOptions = {}) {
    this.transport =
      options.transport ??
      new AiSdkModelRequestTransport({
        generateText: options.generateText,
        streamText: options.streamText,
      })
  }

  public createChatQaMemoryDraft<TOutput = unknown>(
    input: ObjectAuxiliaryRequest<TOutput>
  ): Promise<TOutput> {
    return this.requestObject({
      endpoint: 'memory.chat-qa-draft',
      model: input.model,
      system: [
        '你是一个记忆整理助手，负责把聊天问答或连续多轮对话窗口提炼成可长期复用的记忆。',
        '只保留将来有用的事实、偏好、决策、步骤、命令、约束或结论；不要记录寒暄和一次性过程噪声。',
        '使用原始对话的主要语言输出。',
      ].join('\n'),
      messages: [{ role: 'user', content: input.prompt }],
      schema: input.schema,
      schemaName: input.schemaName,
      schemaDescription: input.schemaDescription,
      maxRetries: input.maxRetries,
      abortSignal: input.abortSignal,
      mapOutput: input.mapOutput,
    })
  }

  public curateMemoryDrafts<TOutput = unknown>(
    input: ObjectAuxiliaryRequest<TOutput>
  ): Promise<TOutput> {
    return this.requestObject({
      endpoint: 'memory.curation',
      model: input.model,
      system: [
        '你是生产环境的记忆清洗助手，负责把原始输入整理成边界清晰、可长期复用的记忆记录。',
        '只保留稳定事实、偏好、决策、约束、纠错、项目/任务上下文和未来可复用步骤；删除寒暄、重复、临时过程、猜测、密钥凭据和敏感原文。',
        '同一主题合并压缩成一条；不同主题拆成多条。每条记忆必须有单一主题和清楚边界。',
        '分层：session=本会话/短期过程，task=具体任务，project=项目范围事实与约定，user=跨项目偏好；禁止输出 knowledge 等非列枚举值。',
        '使用原输入的主要语言输出。按结构化 schema 返回对象，不要输出 Markdown 代码块或额外解释。',
      ].join('\n'),
      messages: [{ role: 'user', content: input.prompt }],
      schema: input.schema,
      schemaName: input.schemaName,
      schemaDescription: input.schemaDescription,
      maxRetries: input.maxRetries,
      abortSignal: input.abortSignal,
      mapOutput: input.mapOutput,
    })
  }

  public selectRelevantMemories<TOutput = unknown>(
    input: ObjectAuxiliaryRequest<TOutput>
  ): Promise<TOutput> {
    return this.requestObject({
      endpoint: 'memory.relevance-select',
      model: input.model,
      system: [
        'You select which stored memories will be useful for processing the user query.',
        'You are given the query, a list of candidate memories (id, title, summary), and recently used tools.',
        'Return the ids of memories that are clearly useful (up to the requested maximum), ordered most relevant first.',
        '- Be selective: if you are unsure a memory helps, leave it out. Returning an empty list is fine.',
        '- If a memory is just usage reference / API docs for a recently used tool, do NOT select it — the tool is already in use.',
        '- DO still select memories containing warnings, gotchas, or known issues about those tools; active use is exactly when those matter.',
        'Return structured JSON only.',
      ].join('\n'),
      messages: [{ role: 'user', content: input.prompt }],
      schema: input.schema,
      schemaName: input.schemaName,
      schemaDescription: input.schemaDescription,
      maxRetries: input.maxRetries,
      abortSignal: input.abortSignal,
      mapOutput: input.mapOutput,
    })
  }

  public generateScheduleRule<TOutput = unknown>(
    input: ObjectAuxiliaryRequest<TOutput>
  ): Promise<TOutput> {
    return this.requestObject({
      endpoint: 'scheduler.rule-generate',
      model: input.model,
      system: [
        'You convert a user\'s natural-language schedule request into one RFC 5545 RRULE body.',
        'Return one RRULE body only (no "RRULE:" prefix, no DTSTART/RDATE/EXDATE/timezone — the app stores start time and timezone separately).',
        'Prefer constructs supported by rrule.js: FREQ, INTERVAL, BYDAY, BYMONTHDAY, BYHOUR, BYMINUTE, BYSECOND, COUNT.',
        '- "every N minutes" -> FREQ=MINUTELY;INTERVAL=N; "every N hours" -> FREQ=HOURLY;INTERVAL=N.',
        '- "every Wednesday" -> FREQ=WEEKLY;BYDAY=WE; "every weekday at 9am" -> FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0.',
        '- "1st of each month at 10:00" -> FREQ=MONTHLY;BYMONTHDAY=1;BYHOUR=10;BYMINUTE=0.',
        '- Use BYHOUR/BYMINUTE only when the user states an explicit time. Do not use COUNT/UNTIL unless the user asks for a finite/ending schedule.',
        'If the input is NOT about a schedule, recurrence, time, date, or cadence, return status "unknown", rrule null, and a short description saying so.',
        'Otherwise return status "ok". The description must be a concise natural-language interpretation of the rule, in the same language as the user input.',
        'Return structured JSON only.',
      ].join('\n'),
      messages: [{ role: 'user', content: input.prompt }],
      schema: input.schema,
      schemaName: input.schemaName,
      schemaDescription: input.schemaDescription,
      maxRetries: input.maxRetries,
      abortSignal: input.abortSignal,
      mapOutput: input.mapOutput,
    })
  }

  public planSubAgentGuidanceRelay<TOutput = unknown>(
    input: ObjectAuxiliaryRequest<TOutput>
  ): Promise<TOutput> {
    return this.requestObject({
      endpoint: 'agent.sub-agent-guidance-relay',
      model: input.model,
      system: [
        'You are the coordinating main agent in a multi-threaded desktop coding assistant.',
        'The user appended non-blocking guidance while sub-agents are still running.',
        'Interpret the guidance, then produce relay messages for only the relevant active sub-agents.',
        'Never copy the user guidance verbatim into relay messages.',
        'Return structured JSON only.',
      ].join('\n'),
      messages: [{ role: 'user', content: input.prompt }],
      schema: input.schema,
      schemaName: input.schemaName,
      schemaDescription: input.schemaDescription,
      maxRetries: input.maxRetries,
      abortSignal: input.abortSignal,
      mapOutput: input.mapOutput,
    })
  }

  public translateThinkingText(input: TranslateThinkingTextRequest): Promise<string> {
    return this.requestStreamText({
      endpoint: 'chat.thinking-translation',
      model: input.model,
      system: [
        'You translate model reasoning text for display in a desktop chat UI.',
        `Translate the input into ${input.targetLanguage}.`,
        'Return only the translated text. Do not summarize, explain, redact, add markdown fences, or change code/path/API literals.',
        'Preserve line breaks and list structure as much as possible.',
      ].join('\n'),
      messages: [{ role: 'user', content: input.sourceText }],
      maxRetries: input.maxRetries,
      abortSignal: input.abortSignal,
      onError: input.onError,
      stopWhen: input.stopWhen,
    })
  }

  public generateGitCommitMessage(input: GenerateGitCommitMessageRequest): Promise<string> {
    return this.requestStreamText({
      endpoint: 'system.git-commit-message',
      model: input.model,
      system: [
        'You write concise Git commit subject lines.',
        'Return exactly one line. Do not wrap it in quotes. Do not output markdown.',
        'Use imperative mood when writing English. Keep it under 72 characters.',
        input.locale === 'zh-CN'
          ? 'Prefer concise Simplified Chinese unless the changed files are clearly English-only.'
          : 'Prefer concise English unless the changed files are clearly Chinese-only.',
      ].join('\n'),
      messages: [{ role: 'user', content: input.prompt }],
      maxRetries: input.maxRetries,
      abortSignal: input.abortSignal,
      onError: input.onError,
      stopWhen: input.stopWhen,
    })
  }

  public summarizeContextSemantics(input: ContextSemanticSummaryRequest): Promise<string> {
    return this.requestText({
      endpoint: 'agent.context-semantic-summary',
      model: input.model,
      system: input.system,
      prompt: input.prompt,
      abortSignal: input.abortSignal,
      maxOutputTokens: input.maxOutputTokens,
    })
  }

  public openAgentStreamTurn<TToolSet extends ToolSet = ToolSet>(
    input: ModelRequestStreamTextInput<TToolSet>
  ): ModelRequestStreamTextResult<TToolSet> {
    return this.transport.streamText<TToolSet>({
      endpoint: 'agent.stream-turn',
      request: input,
    })
  }

  public openAgentQueryTurn<TToolSet extends ToolSet = ToolSet>(
    input: ModelRequestStreamTextInput<TToolSet>
  ): ModelRequestStreamTextResult<TToolSet> {
    return this.transport.streamText<TToolSet>({
      endpoint: 'agent.query-turn',
      request: input,
    })
  }

  public openPureChatStream(
    input: ModelRequestStreamTextInput
  ): ModelRequestStreamTextResult {
    return this.transport.streamText({
      endpoint: 'chat.pure-turn',
      request: input,
    })
  }

  private async requestText(input: ModelRequestTextInput): Promise<string> {
    const { endpoint, ...request } = input
    const result = await this.transport.generateText({ endpoint, request })
    return result.text
  }

  private openStream<TToolSet extends ToolSet = ToolSet>(
    input: ModelRequestOpenStreamInput<TToolSet>
  ): ModelRequestStreamTextResult<TToolSet> {
    const { endpoint, ...request } = input
    return this.transport.streamText<TToolSet>({
      endpoint,
      request: request as ModelRequestStreamTextInput<TToolSet>,
    })
  }

  private async requestObject<TOutput = unknown>(
    input: ModelRequestObjectInput<TOutput>
  ): Promise<TOutput> {
    const result = await this.transport.generateText({
      endpoint: input.endpoint,
      request: {
        model: input.model,
        system: input.system,
        messages: input.messages,
        output: this.transport.createObjectOutput({
          schema: input.schema,
          schemaName: input.schemaName,
          schemaDescription: input.schemaDescription,
        }),
        maxRetries: input.maxRetries,
        maxOutputTokens: input.maxOutputTokens,
        abortSignal: input.abortSignal,
      },
    })

    return input.mapOutput ? input.mapOutput(result.output) : (result.output as TOutput)
  }

  private async requestStreamText(input: ModelRequestStreamTextInputToString): Promise<string> {
    const stream = this.openStream({
      endpoint: input.endpoint,
      model: input.model,
      system: input.system,
      messages: input.messages,
      maxRetries: input.maxRetries,
      abortSignal: input.abortSignal,
      onError: input.onError,
    })

    let text = ''
    for await (const chunk of stream.textStream) {
      text += chunk
      if (input.stopWhen?.(text)) break
    }

    return text
  }
}

export { ModelRequestService }
export type { ModelRequestServiceOptions }

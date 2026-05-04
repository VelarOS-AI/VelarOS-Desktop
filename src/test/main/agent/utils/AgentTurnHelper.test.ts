import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../../shared/extensions'
import { AppError } from '../../../../shared/error'
import { AgentTurnHelper } from '../../../../main/agent/utils/AgentTurnHelper'

interface AgentTurnHelperInspection {
  consumeAssistantStream(
    fullStream: AsyncIterable<unknown>,
    turnState: {
      turn: number
      hasToolUse: boolean
      accumulatedText: string
      hasVisibleOutput: boolean
    },
    args: {
      abortSignal: AbortSignal
      executor: unknown
      events: unknown
    }
  ): Promise<unknown[]>
  isTransientConnectionError(error: AppError): boolean
  buildErrorFingerprint(error: unknown): string
  shouldRetryConnectionError(
    error: unknown,
    attempt: number,
    options: {
      abortSignal: AbortSignal
      hasVisibleOutput?: () => boolean
      hasToolUse?: () => boolean
    }
  ): boolean
  getRetryDelayMs(attempt: number): number
  appendAssistantMessage(history: unknown[], assistantContent: unknown[]): void
}

function createInspector(): AgentTurnHelperInspection {
  return new AgentTurnHelper({} as never) as unknown as AgentTurnHelperInspection
}

async function* createEmptyStream(): AsyncIterable<unknown> {}

async function* createRawDeepSeekReasoningStream(): AsyncIterable<unknown> {
  yield {
    type: 'raw',
    rawValue: {
      choices: [
        {
          delta: {
            reasoning_content: '先分析问题。',
          },
        },
      ],
    },
  }
}

test('AgentTurnHelper recognizes nested AI retry connection failures', () => {
  const inspector = createInspector()
  const socketError = Object.assign(new Error('other side closed'), {
    code: 'UND_ERR_SOCKET',
  })
  const apiError = Object.assign(new Error('Cannot connect to API: other side closed'), {
    name: 'AI_APICallError',
    cause: socketError,
  })
  const retryError = Object.assign(
    new Error('Failed after 3 attempts. Last error: Cannot connect to API: other side closed'),
    {
      name: 'AI_RetryError',
      lastError: apiError,
      errors: [apiError],
    }
  )

  assert.equal(inspector.isTransientConnectionError(AppError.from(retryError)), true)
})

test('AgentTurnHelper rejects empty assistant streams instead of completing silently', async () => {
  const inspector = createInspector()

  await assert.rejects(
    () =>
      inspector.consumeAssistantStream(
        createEmptyStream(),
        {
          turn: 1,
          hasToolUse: false,
          accumulatedText: '',
          hasVisibleOutput: false,
        },
        {
          abortSignal: new AbortController().signal,
          executor: {},
          events: {},
        }
      ),
    (error) => error instanceof AppError && error.code === 'MODEL_EMPTY_RESPONSE'
  )
})

test('AgentTurnHelper maps DeepSeek raw reasoning_content into reasoning deltas', async () => {
  const inspector = createInspector()
  const reasoningDeltas: string[] = []

  const content = await inspector.consumeAssistantStream(
    createRawDeepSeekReasoningStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      executor: {},
      events: {
        emitReasoningDelta: ({ text }: { text: string }) => {
          reasoningDeltas.push(text)
        },
      },
    }
  )

  assert.deepEqual(content, [{ type: 'reasoning', text: '先分析问题。' }])
  assert.deepEqual(reasoningDeltas, ['先分析问题。'])
})

test('AgentTurnHelper keeps display-only reasoning out of model history', () => {
  const inspector = createInspector()
  const history: unknown[] = []

  inspector.appendAssistantMessage(history, [
    { type: 'reasoning', text: '内部思考' },
    { type: 'text', text: '最终回答' },
  ])

  assert.deepEqual(history, [
    {
      role: 'assistant',
      content: [{ type: 'text', text: '最终回答' }],
    },
  ])
})

test('AgentTurnHelper fingerprints RetryError lastError and errors details', () => {
  const inspector = createInspector()
  const retryError = Object.assign(new Error('Failed after 3 attempts'), {
    name: 'AI_RetryError',
    lastError: new Error(
      'Client network socket disconnected before secure TLS connection was established'
    ),
    errors: [new Error('Connect Timeout Error')],
  })
  const fingerprint = inspector.buildErrorFingerprint(AppError.from(retryError)).toLowerCase()

  assert.match(fingerprint, /secure tls connection/)
  assert.match(fingerprint, /connect timeout error/)
})

test('AgentTurnHelper does not retry non-network API errors', () => {
  const inspector = createInspector()
  const retryableApiError = Object.assign(new Error('Too many requests'), {
    name: 'AI_APICallError',
    isRetryable: true,
    statusCode: 429,
  })
  const quotaError = Object.assign(new Error('You exceeded your current quota.'), {
    name: 'AI_APICallError',
    code: 'insufficient_quota',
  })

  assert.equal(inspector.isTransientConnectionError(AppError.from(retryableApiError)), false)
  assert.equal(inspector.isTransientConnectionError(AppError.from(quotaError)), false)
})

test('AgentTurnHelper does not retry authorization failures wrapped as connection errors', () => {
  const inspector = createInspector()
  const authError = Object.assign(new Error('Cannot connect to API: 401 Unauthorized'), {
    name: 'AI_APICallError',
  })
  const retryError = Object.assign(
    new Error('Failed after 3 attempts. Last error: Cannot connect to API: 401 Unauthorized'),
    {
      name: 'AI_RetryError',
      lastError: authError,
      errors: [authError],
    }
  )

  assert.equal(
    inspector.shouldRetryConnectionError(retryError, 1, {
      abortSignal: new AbortController().signal,
    }),
    false
  )
  assert.equal(inspector.isTransientConnectionError(AppError.from(retryError)), false)
})

test('AgentTurnHelper does not retry quota errors mixed with prior connection failures', () => {
  const inspector = createInspector()
  const networkError = Object.assign(new Error('Cannot connect to API: other side closed'), {
    name: 'AI_APICallError',
    cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }),
  })
  const quotaError = {
    type: 'error',
    sequence_number: 2,
    error: {
      type: 'insufficient_quota',
      code: 'insufficient_quota',
      message:
        'You exceeded your current quota, please check your plan and billing details. For more information on this error, read the docs: https://platform.openai.com/docs/guides/error-codes/api-errors.',
      param: null,
    },
  }
  const retryError = Object.assign(
    new Error('Failed after 2 attempts. Last error: insufficient_quota'),
    {
      name: 'AI_RetryError',
      lastError: quotaError,
      errors: [networkError, quotaError],
    }
  )

  assert.equal(
    inspector.shouldRetryConnectionError(retryError, 1, {
      abortSignal: new AbortController().signal,
    }),
    false
  )
  assert.equal(inspector.isTransientConnectionError(AppError.from(retryError)), false)
})

test('AgentTurnHelper caps connection retries at five fixed-delay attempts', () => {
  const inspector = createInspector()
  const networkError = Object.assign(new Error('Cannot connect to API: Connect Timeout Error'), {
    name: 'AI_APICallError',
    cause: Object.assign(new Error('Connect Timeout Error'), { code: 'ETIMEDOUT' }),
    statusCode: undefined,
  })

  assert.equal(inspector.getRetryDelayMs(1), 3_000)
  assert.equal(inspector.getRetryDelayMs(4), 3_000)
  assert.equal(
    inspector.shouldRetryConnectionError(networkError, 5, {
      abortSignal: new AbortController().signal,
    }),
    true
  )
  assert.equal(
    inspector.shouldRetryConnectionError(networkError, 6, {
      abortSignal: new AbortController().signal,
    }),
    false
  )
})

test('AgentTurnHelper retries pure connection failures without API status', () => {
  const inspector = createInspector()
  const networkError = Object.assign(new Error('Cannot connect to API: Connect Timeout Error'), {
    name: 'AI_APICallError',
    cause: Object.assign(new Error('Connect Timeout Error'), { code: 'ETIMEDOUT' }),
    statusCode: undefined,
  })

  assert.equal(
    inspector.shouldRetryConnectionError(networkError, 1, {
      abortSignal: new AbortController().signal,
    }),
    true
  )
})

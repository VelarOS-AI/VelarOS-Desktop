/**
 * 主进程环境变量集中入口。
 *
 * 设计要点：
 *  - 启动期 `validateMainProcessEnv()` 用 envalid 校验类型 / 选项；缺失或非法值立即抛错，便于尽早发现配置问题。
 *  - 运行时通过 `env` 访问器按需重新读取环境变量，**不快照**：保留测试改写环境变量后再触发逻辑的能力。
 *  - 这里只关心业务自定义或项目专属环境变量；系统级环境变量继续在消费侧直接读，避免与系统语义混淆。
 *
 * 新增环境变量时请在 envalid schema 与 `env` 访问器中各加一处，保持单一真源。
 */

import { cleanEnv, str } from 'envalid'

const NodeEnvChoices = ['development', 'production', 'test'] as const
type NodeEnvValue = (typeof NodeEnvChoices)[number]

/**
 * 启动期校验主进程环境变量配置。
 *
 * 必须在 `dotenv/config` 之后、任何业务模块初始化之前调用。
 */
export function validateMainProcessEnv(): void {
  cleanEnv(process.env, {
    NODE_ENV: str({ choices: NodeEnvChoices, default: 'production' }),
    VELAROS_SELF_ITERATION_APP_GATEWAY: str({ default: 'auto' }),
    VELAROS_SELF_ITERATION_APP_GATEWAY_HOST: str({ default: '127.0.0.1' }),
    VELAROS_SELF_ITERATION_APP_GATEWAY_PORT: str({ default: '8788' }),
    TAVILY_API_KEY: str({ default: '' }),
    TAVILY_BASE_URL: str({ default: '' }),
    VELAROS_OLLAMA_BASE_URL: str({ default: '' }),
    VELAROS_OLLAMA_CHAT_MODEL: str({ default: '' }),
    VELAROS_OLLAMA_EMBEDDING_MODEL: str({ default: '' }),
    VELAROS_OLLAMA_CONTEXT_WINDOW: str({ default: '' }),
    // Token 估算引擎；详见 packages/core/src/utils/tokenizer.ts。
    // 实际读取在 @velaros/core 内 `process.env` 直读，这里仅做启动期类型/选项校验。
    VELAROS_TOKENIZER_ENGINE: str({ choices: ['heuristic', 'tiktoken'], default: 'heuristic' }),
  })
}

function readStringEnv(value: string | undefined): string {
  return value ?? ''
}

/**
 * 类型化环境变量访问器。
 *
 * 每个 getter 都会重新读取 `process.env`，让测试 `process.env.X = '...'` 之后再触发逻辑能立即生效。
 * 校验只在启动期跑一次；这里不再做选项校验，仅负责类型转换。
 */
export const env = {
  get NODE_ENV(): NodeEnvValue {
    const raw = process.env.NODE_ENV
    if (raw === 'development' || raw === 'test') {
      return raw
    }
    return 'production'
  },
  get VELAROS_SELF_ITERATION_APP_GATEWAY(): string {
    return readStringEnv(process.env.VELAROS_SELF_ITERATION_APP_GATEWAY || 'auto')
  },
  get VELAROS_SELF_ITERATION_APP_GATEWAY_HOST(): string {
    return readStringEnv(process.env.VELAROS_SELF_ITERATION_APP_GATEWAY_HOST || '127.0.0.1')
  },
  get VELAROS_SELF_ITERATION_APP_GATEWAY_PORT(): string {
    return readStringEnv(process.env.VELAROS_SELF_ITERATION_APP_GATEWAY_PORT || '8788')
  },
  get TAVILY_API_KEY(): string {
    return readStringEnv(process.env.TAVILY_API_KEY)
  },
  get TAVILY_BASE_URL(): string {
    return readStringEnv(process.env.TAVILY_BASE_URL)
  },
  get VELAROS_OLLAMA_BASE_URL(): string {
    return readStringEnv(process.env.VELAROS_OLLAMA_BASE_URL)
  },
  get VELAROS_OLLAMA_CHAT_MODEL(): string {
    return readStringEnv(process.env.VELAROS_OLLAMA_CHAT_MODEL)
  },
  get VELAROS_OLLAMA_EMBEDDING_MODEL(): string {
    return readStringEnv(process.env.VELAROS_OLLAMA_EMBEDDING_MODEL)
  },
  get VELAROS_OLLAMA_CONTEXT_WINDOW(): string {
    return readStringEnv(process.env.VELAROS_OLLAMA_CONTEXT_WINDOW)
  },
} as const

export type MainProcessEnv = typeof env

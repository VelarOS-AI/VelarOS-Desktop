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

import type { AgentExecutionLimitOverrides } from '@velaros-ai/agent-runtime'
import { AppError } from '@velaros-ai/core/error'
import { cleanEnv, str } from 'envalid'

const NodeEnvChoices = ['development', 'production', 'test'] as const
type NodeEnvValue = (typeof NodeEnvChoices)[number]
const CloudMarketChoices = ['auto', 'cn', 'global'] as const
type CloudMarketValue = (typeof CloudMarketChoices)[number]
const DefaultVelarWebsiteUrl = 'https://velaros.cn'
const DefaultVelarCloudUrl = 'https://8.152.209.233/api'
const MaxAgentRuntimeTimerMs = 2_147_483_647

export interface VelarOSDeploymentConfiguration {
  /** 当前国内版或国际版面向浏览器的官网 origin。 */
  readonly websiteOrigin: string
  /** VelarOS Cloud API 基地址；与官网同源时包含 `/api` 前缀。 */
  readonly cloudBaseUrl: string
  /** 当前发行版本对外展示的支持邮箱。 */
  readonly supportEmail: string
  /** 签名路由清单中的账户事实源；静态环境覆盖时为空。 */
  readonly dataSourceId?: string
  readonly routingMarket?: Exclude<CloudMarketValue, 'auto'>
}

/**
 * 启动期校验主进程环境变量配置。
 *
 * 必须在 `dotenv/config` 之后、任何业务模块初始化之前调用。
 */
export function validateMainProcessEnv(): void {
  cleanEnv(process.env, {
    NODE_ENV: str({ choices: NodeEnvChoices, default: 'production' }),
    TAVILY_API_KEY: str({ default: '' }),
    TAVILY_BASE_URL: str({ default: '' }),
    VELAROS_OLLAMA_BASE_URL: str({ default: '' }),
    VELAROS_OLLAMA_CHAT_MODEL: str({ default: '' }),
    VELAROS_OLLAMA_CONTEXT_WINDOW: str({ default: '' }),
    VELAROS_WEBSITE_URL: str({ default: DefaultVelarWebsiteUrl }),
    VELAROS_CLOUD_URL: str({ default: '' }),
    VELAROS_SUPPORT_EMAIL: str({ default: '' }),
    VELAROS_MARKET: str({ choices: CloudMarketChoices, default: 'auto' }),
    // 兼容旧开发环境；新配置统一使用 VELAROS_MARKET。
    VELAROS_CLOUD_MARKET: str({ choices: CloudMarketChoices, default: 'auto' }),
    VELAROS_STORAGE_MIGRATION_PUBLIC_KEYS_JSON: str({ default: '' }),
    VELAROS_AGENT_EXECUTION_WALL_CLOCK_TIMEOUT_MS: str({ default: '' }),
    VELAROS_AGENT_GOAL_WALL_CLOCK_TIMEOUT_MS: str({ default: '' }),
    VELAROS_AGENT_MAX_TURNS: str({ default: '' }),
    VELAROS_SUB_AGENT_SOFT_DEADLINE_MS: str({ default: '' }),
    VELAROS_SUB_AGENT_MAX_TURNS: str({ default: '' }),
    VELAROS_AGENT_STREAM_IDLE_TIMEOUT_MS: str({ default: '' }),
    // Token 估算引擎；详见 packages/core/src/utils/tokenizer.ts。
    // 实际读取在 @velaros-ai/core 内 `process.env` 直读，这里仅做启动期类型/选项校验。
    VELAROS_TOKENIZER_ENGINE: str({ choices: ['heuristic', 'tiktoken'], default: 'heuristic' }),
  })
  readVelarOSDeploymentConfiguration()
  readAgentExecutionLimitOverrides()
}

function readStringEnv(value: string | undefined): string {
  return value ?? ''
}

function parseHttpUrl(value: string, name: string): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch (error) {
    throw new AppError('VALIDATION', `${name} 必须是绝对 HTTP(S) URL。`, error)
  }
  const loopback =
    url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new AppError('VALIDATION', `${name} 在本地开发以外必须使用 HTTPS。`)
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new AppError('VALIDATION', `${name} 不能包含凭据、查询参数或片段。`)
  }
  return url
}

function normalizeWebsiteOrigin(value: string): string {
  const url = parseHttpUrl(value, 'VELAROS_WEBSITE_URL')
  if (url.pathname !== '/' && url.pathname !== '') {
    throw new AppError('VALIDATION', 'VELAROS_WEBSITE_URL 必须是不带路径的 origin。')
  }
  return url.origin
}

function normalizeCloudBaseUrl(value: string): string {
  const url = parseHttpUrl(value, 'VELAROS_CLOUD_URL')
  return url.toString().replace(/\/$/u, '')
}

function normalizeSupportEmail(value: string): string {
  const email = value.trim().toLowerCase()
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) {
    throw new AppError('VALIDATION', 'VELAROS_SUPPORT_EMAIL 必须是有效邮箱地址。')
  }
  return email
}

function deriveSupportEmail(websiteOrigin: string): string {
  const hostname = new URL(websiteOrigin).hostname.replace(/^(?:global|www)\./u, '')
  return `support@${hostname}`
}

/**
 * 一次读取完整部署快照，防止国内版与国际版混用不同 origin。
 * `VELAROS_CLOUD_URL` 可留空；当前候选版默认使用内置 Cloud 入口，后续由签名路由清单接管。
 */
export function readVelarOSDeploymentConfiguration(): VelarOSDeploymentConfiguration {
  const websiteOrigin = normalizeWebsiteOrigin(
    readStringEnv(process.env.VELAROS_WEBSITE_URL).trim() || DefaultVelarWebsiteUrl
  )
  const cloudBaseUrl = normalizeCloudBaseUrl(
    readStringEnv(process.env.VELAROS_CLOUD_URL).trim() || DefaultVelarCloudUrl
  )
  const supportEmail = normalizeSupportEmail(
    readStringEnv(process.env.VELAROS_SUPPORT_EMAIL).trim() || deriveSupportEmail(websiteOrigin)
  )
  return { websiteOrigin, cloudBaseUrl, supportEmail }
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
    if (raw === 'development' || raw === 'test') return raw
    return 'production'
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
  get VELAROS_OLLAMA_CONTEXT_WINDOW(): string {
    return readStringEnv(process.env.VELAROS_OLLAMA_CONTEXT_WINDOW)
  },
  get VELAROS_WEBSITE_URL(): string {
    return readVelarOSDeploymentConfiguration().websiteOrigin
  },
  get VELAROS_CLOUD_URL(): string {
    return readVelarOSDeploymentConfiguration().cloudBaseUrl
  },
  get VELAROS_SUPPORT_EMAIL(): string {
    return readVelarOSDeploymentConfiguration().supportEmail
  },
  get VELAROS_MARKET(): CloudMarketValue {
    const raw = process.env.VELAROS_MARKET ?? process.env.VELAROS_CLOUD_MARKET
    if (raw === 'cn' || raw === 'global') return raw
    return 'auto'
  },
  get VELAROS_CLOUD_MARKET(): CloudMarketValue {
    const raw = process.env.VELAROS_MARKET ?? process.env.VELAROS_CLOUD_MARKET
    if (raw === 'cn' || raw === 'global') return raw
    return 'auto'
  },
  get VELAROS_STORAGE_MIGRATION_PUBLIC_KEYS_JSON(): string {
    return readStringEnv(process.env.VELAROS_STORAGE_MIGRATION_PUBLIC_KEYS_JSON)
  },
  get VELAROS_AGENT_EXECUTION_WALL_CLOCK_TIMEOUT_MS(): string {
    return readStringEnv(process.env.VELAROS_AGENT_EXECUTION_WALL_CLOCK_TIMEOUT_MS)
  },
  get VELAROS_AGENT_GOAL_WALL_CLOCK_TIMEOUT_MS(): string {
    return readStringEnv(process.env.VELAROS_AGENT_GOAL_WALL_CLOCK_TIMEOUT_MS)
  },
  get VELAROS_AGENT_MAX_TURNS(): string {
    return readStringEnv(process.env.VELAROS_AGENT_MAX_TURNS)
  },
  get VELAROS_SUB_AGENT_SOFT_DEADLINE_MS(): string {
    return readStringEnv(process.env.VELAROS_SUB_AGENT_SOFT_DEADLINE_MS)
  },
  get VELAROS_SUB_AGENT_MAX_TURNS(): string {
    return readStringEnv(process.env.VELAROS_SUB_AGENT_MAX_TURNS)
  },
  get VELAROS_AGENT_STREAM_IDLE_TIMEOUT_MS(): string {
    return readStringEnv(process.env.VELAROS_AGENT_STREAM_IDLE_TIMEOUT_MS)
  },
} as const

function parsePositiveAgentRuntimeInteger(
  name: string,
  rawValue: string,
  maximum?: number
): number | undefined {
  const value = rawValue.trim()
  if (!value) return undefined
  if (!/^\d+$/u.test(value)) {
    throw new AppError('VALIDATION', `${name} 必须是正整数。`)
  }
  const parsed = Number(value)
  if (
    !Number.isSafeInteger(parsed) ||
    parsed <= 0 ||
    (maximum !== undefined && parsed > maximum)
  ) {
    const upperBound = maximum === undefined ? '' : `且不大于 ${maximum}`
    throw new AppError('VALIDATION', `${name} 必须是正整数${upperBound}。`)
  }
  return parsed
}

function parseAgentRuntimeMaxTurns(
  name: string,
  rawValue: string
): number | null | undefined {
  const value = rawValue.trim().toLowerCase()
  if (!value) return undefined
  if (value === '0' || value === 'unlimited' || value === 'none') return null
  return parsePositiveAgentRuntimeInteger(name, value)
}

/**
 * 读取 Desktop 宿主注入 Kernel 的执行限制覆盖。
 *
 * 空值沿用 Kernel 默认；轮次填 0/unlimited/none 表示无限。配置在进程启动时形成一次快照，
 * 不改变已经开始的执行。
 */
export function readAgentExecutionLimitOverrides(): AgentExecutionLimitOverrides {
  const standardExecutionWallClockTimeoutMs = parsePositiveAgentRuntimeInteger(
    'VELAROS_AGENT_EXECUTION_WALL_CLOCK_TIMEOUT_MS',
    env.VELAROS_AGENT_EXECUTION_WALL_CLOCK_TIMEOUT_MS,
    MaxAgentRuntimeTimerMs
  )
  const goalExecutionWallClockTimeoutMs = parsePositiveAgentRuntimeInteger(
    'VELAROS_AGENT_GOAL_WALL_CLOCK_TIMEOUT_MS',
    env.VELAROS_AGENT_GOAL_WALL_CLOCK_TIMEOUT_MS,
    MaxAgentRuntimeTimerMs
  )
  const primaryMaxTurns = parseAgentRuntimeMaxTurns(
    'VELAROS_AGENT_MAX_TURNS',
    env.VELAROS_AGENT_MAX_TURNS
  )
  const subAgentSoftDeadlineMs = parsePositiveAgentRuntimeInteger(
    'VELAROS_SUB_AGENT_SOFT_DEADLINE_MS',
    env.VELAROS_SUB_AGENT_SOFT_DEADLINE_MS,
    MaxAgentRuntimeTimerMs
  )
  const subAgentMaxTurns = parseAgentRuntimeMaxTurns(
    'VELAROS_SUB_AGENT_MAX_TURNS',
    env.VELAROS_SUB_AGENT_MAX_TURNS
  )
  const modelStreamIdleTimeoutMs = parsePositiveAgentRuntimeInteger(
    'VELAROS_AGENT_STREAM_IDLE_TIMEOUT_MS',
    env.VELAROS_AGENT_STREAM_IDLE_TIMEOUT_MS,
    MaxAgentRuntimeTimerMs
  )

  return {
    ...(standardExecutionWallClockTimeoutMs === undefined
      ? {}
      : { standardExecutionWallClockTimeoutMs }),
    ...(goalExecutionWallClockTimeoutMs === undefined
      ? {}
      : { goalExecutionWallClockTimeoutMs }),
    ...(primaryMaxTurns === undefined ? {} : { primaryMaxTurns }),
    ...(subAgentSoftDeadlineMs === undefined ? {} : { subAgentSoftDeadlineMs }),
    ...(subAgentMaxTurns === undefined ? {} : { subAgentMaxTurns }),
    ...(modelStreamIdleTimeoutMs === undefined ? {} : { modelStreamIdleTimeoutMs }),
  }
}

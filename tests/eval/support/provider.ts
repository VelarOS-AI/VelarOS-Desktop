import { generateText } from 'ai'

import { AirJellyAutoModelId } from '@velaros/core/constants/modelCatalog'
import { AirJellyGatewayBaseURL } from '@velaros/core/constants/modelProviderManifest'
import { airJellyGatewayClient,AirJellyModelAdapter } from '@velaros/model-runtime'

import { EvalInfraError } from './errors'
import type {
  EvalCassette,
  EvalGenerateRequest,
  EvalGenerateResult,
  EvalProvider,
} from './types'

/**
 * Mock provider：从 cassette 按 caseId 回放，零成本、完全确定性。
 *
 * 这是 PR 阻塞层（agent-eval:mock）的执行引擎，也是真模型 eval 的录制目标。
 */
export function createMockProvider(cassette: EvalCassette): EvalProvider {
  return {
    id: 'mock',
    cost: 'free',
    generate: (request: EvalGenerateRequest): Promise<EvalGenerateResult> => {
      const recorded = cassette[request.caseId]
      if (!recorded) {
        return Promise.reject(
          new EvalInfraError(
            `cassette 缺少用例 "${request.caseId}" 的录制；先用 eval:real 录制，再用于 mock 回放。`
          )
        )
      }
      return Promise.resolve(recorded)
    },
  }
}

/**
 * 解析 real 模式 provider。
 *
 * 默认 AirJelly。provider 由环境变量 `VELAROS_EVAL_PROVIDER` 选择，沿用仓库 `VELAROS_*` 约定。
 */
export function resolveRealProvider(env: NodeJS.ProcessEnv): EvalProvider {
  const id = (env.VELAROS_EVAL_PROVIDER ?? 'airjelly').trim() || 'airjelly'

  switch (id) {
    case 'airjelly':
      return createAirJellyProvider(env)
    default:
      throw new EvalInfraError(
        `未知 eval provider "${id}"。当前仅默认支持 airjelly；裸 key provider 需显式接线并降低预算上限。`
      )
  }
}

/**
 * AirJelly real provider：经 `@velaros/model-runtime` gateway client 调用真实模型。
 *
 * 无头 session 由 `VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN` 注入（C3），禁止交互式 OAuth，
 * 且不会把 eval token 写入桌面端 session cache。
 */
function createAirJellyProvider(env: NodeJS.ProcessEnv): EvalProvider {
  const refreshToken = env.VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN?.trim()
  if (!refreshToken) {
    return {
      id: 'airjelly',
      cost: 'paid',
      generate: (): Promise<EvalGenerateResult> =>
        Promise.reject(
          new EvalInfraError(
            'AirJelly real eval 缺少 VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN；无头环境无法走交互式 OAuth。'
          )
        ),
    }
  }

  airJellyGatewayClient.configureHeadlessSession(refreshToken)

  const gatewayUrl = env.VELAROS_EVAL_AIRJELLY_GATEWAY_URL?.trim() || AirJellyGatewayBaseURL
  const tier = env.VELAROS_EVAL_AIRJELLY_TIER?.trim() || AirJellyAutoModelId
  const adapter = new AirJellyModelAdapter(['airjelly'])
  const languageModel = adapter.createLanguageModelFactory({
    provider: 'airjelly',
    apiKey: 'eval',
    baseURL: gatewayUrl,
  })(tier)

  return {
    id: 'airjelly',
    cost: 'paid',
    generate: async (request, signal): Promise<EvalGenerateResult> => {
      try {
        const result = await generateText({
          model: languageModel,
          system: request.system,
          prompt: request.prompt,
          maxOutputTokens: request.maxOutputTokens,
          abortSignal: signal,
        })

        return {
          text: result.text,
          usage: {
            inputTokens: result.usage?.inputTokens ?? 0,
            outputTokens: result.usage?.outputTokens ?? 0,
          },
        }
      } catch (error) {
        if (error instanceof EvalInfraError) {
          throw error
        }
        const message = error instanceof Error ? error.message : String(error)
        throw new EvalInfraError(`AirJelly eval 请求失败：${message}`)
      }
    },
  }
}

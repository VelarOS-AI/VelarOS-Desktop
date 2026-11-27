import { createHash } from 'node:crypto'

import type { OpenAIGatewayProviderId, SystemConfig } from '@velaros/ipc'
import { OpenAIGatewayProviderIds } from '@velaros/ipc'

import type { AgentProviderRuntimeConfig, ChatProviderId } from '@velaros-ai/velaros/model'
import { OpenAICompatibleGatewayDefaultBaseURL } from '@velaros-ai/velaros/model/contracts'

type GatewayConfig = AgentProviderRuntimeConfig & { provider: OpenAIGatewayProviderId }

export interface OpenAIGatewaySwitch {
  from: GatewayConfig
  to: GatewayConfig
}

/** 两个预设只在连接一致或另一方尚未配置时参与协议切换。 */
export function planOpenAIGatewaySelection(
  system: SystemConfig,
  provider: ChatProviderId
): { provider: ChatProviderId; fallback?: OpenAIGatewaySwitch } {
  const from = gatewayConfig(system, provider)
  if (!from?.enabled || !from.apiKey || !from.baseURL) return { provider }
  const other = OpenAIGatewayProviderIds.find((id) => id !== provider)!
  const to = gatewayConfig(system, other)
  if (!to?.enabled) return { provider }
  const matches = to.apiKey === from.apiKey && to.baseURL === from.baseURL
  if (
    !matches &&
    (to.apiKey ||
      (to.baseURL !== OpenAICompatibleGatewayDefaultBaseURL && to.baseURL !== from.baseURL))
  )
    return { provider }

  const preference = system.openAIGatewayPreference
  if (
    matches &&
    preference?.provider === to.provider &&
    preference.connectionHash === hashGatewayConnection(from)
  )
    return { provider: to.provider, fallback: { from: to, to: from } }
  return { provider, fallback: { from, to } }
}

/** 凭据或服务地址一经修改，原连接上成功的协议不再适用。 */
export function hashGatewayConnection(
  config: Pick<AgentProviderRuntimeConfig, 'apiKey' | 'baseURL'>
): string {
  return createHash('sha256')
    .update(JSON.stringify([config.baseURL, config.apiKey]))
    .digest('hex')
}

/** 用户在设置中主动选择另一项时，重新以该项为首选。 */
export function isOpenAIGatewayProvider(
  provider: ChatProviderId
): provider is OpenAIGatewayProviderId {
  return (OpenAIGatewayProviderIds as readonly ChatProviderId[]).includes(provider)
}

function gatewayConfig(system: SystemConfig, provider: ChatProviderId): GatewayConfig | undefined {
  if (!isOpenAIGatewayProvider(provider)) return undefined
  const config = system.providerRuntimeConfigs.find((item) => item.provider === provider)
  return config && { ...config, provider }
}

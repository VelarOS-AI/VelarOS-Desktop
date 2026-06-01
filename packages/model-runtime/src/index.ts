import '@velaros/core/extensions'

export type { ResolvedAgentModelRuntime } from './AgentModelResolver'
export { AgentModelResolver } from './AgentModelResolver'
export type { AgentProvider } from './AgentModelRuntime'
export { AgentModelRuntime } from './AgentModelRuntime'
export type {
  AirJellyAgentModelConfig,
  AirJellyGatewayClient,
  AirJellyGatewayHostBridge,
  AirJellyModelTierList,
  AirJellyModelTierOption,
} from './AirJellyGatewayClient'
export {
  airJellyGatewayClient,
  buildAirJellyAgentModelUrl,
  buildAirJellyModelTiersUrl,
} from './AirJellyGatewayClient'
export type { AirJellySession } from './AirJellyGatewaySessionStore'
export type { AirJellyGatewayRuntimeConfig } from './AirJellyGatewaySigner'
export {
  AirJellyModelAdapter,
  applyAirJellyOpenRouterReasoningRequestBody,
  createAirJellyReasoningProviderOptions,
  resolveAirJellyGatewayTier,
  resolveAirJellyMaxOutputTokens,
  shouldEnableAirJellyReasoning,
} from './AirJellyModelAdapter'
export { AnthropicModelAdapter } from './AnthropicModelAdapter'
export { DeepSeekModelAdapter } from './DeepSeekModelAdapter'
export { GoogleModelAdapter } from './GoogleModelAdapter'
export type { EmbeddingRequest, LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
export type { ModelAdapterRegistry } from './ModelAdapterRegistry'
export { modelAdapterRegistry } from './ModelAdapterRegistry'
export { OpenAICompatibleModelAdapter } from './OpenAICompatibleModelAdapter'
export { OpenAIModelAdapter } from './OpenAIModelAdapter'
export {
  applyThinkingDepthProviderOptions,
  createThinkingDepthProviderOptions,
  mergeOpenRouterReasoning,
  normalizeThinkingDepth,
  resolveThinkingBudget,
  resolveThinkingDepthEffort,
} from './ThinkingDepthModelOptions'

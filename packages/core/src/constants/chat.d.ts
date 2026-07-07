import '../extensions';
import type { AgentProviderRuntimeConfig, ChatConfig, ChatProviderId } from '@velaros/core/types';
import { type ModelProviderOperationalManifest } from './modelProviderManifest';
export type { ProviderModelResolution } from './modelCatalog';
export { getResolvedProviderModel, getVisibleProviderModels, resolveModelContextWindow, resolveProviderModelSelection, } from './modelCatalog';
export { AirJellyGatewayBaseURL, DirectOpenAICompatibleProviderIds, getModelProviderIdsByAdapterKind, getModelProviderOperationalManifest, type ModelProviderAdapterKind, type ModelProviderOperationalManifest, ModelProviderOperationalManifests, type ModelProviderValidationKind, OpenAICompatibleGatewayDefaultBaseURL, OpenRouterCompatibleProviderIds, } from './modelProviderManifest';
export interface ChatProviderPreset extends ModelProviderOperationalManifest {
    modelSuggestions: string[];
    defaultModel: string;
}
export declare const ModelProviderManifests: ChatProviderPreset[];
export declare const ChatProviderPresets: ChatProviderPreset[];
export declare function getModelProviderManifest(providerId: ChatProviderId): ChatProviderPreset;
export declare function getChatProviderApiKeyEnv(providerId: ChatProviderId): string;
export declare function normalizeChatBaseURLValue(baseURL: string): string;
export declare function resolveChatBaseURL(config: Pick<ChatConfig, 'provider' | 'baseURL'>): string;
export declare const DefaultChatConfig: ChatConfig;
export declare function createDefaultProviderRuntimeConfigs(): AgentProviderRuntimeConfig[];
export declare function getDefaultProviderRuntimeConfig(providerId: ChatProviderId): AgentProviderRuntimeConfig;
//# sourceMappingURL=chat.d.ts.map
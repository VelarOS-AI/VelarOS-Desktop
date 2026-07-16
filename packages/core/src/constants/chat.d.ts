import '../extensions';
import type { AgentProviderRuntimeConfig, ChatConfig, ChatProviderId, ProviderScriptManifest } from '@velaros/core/types';
import { type ModelProviderOperationalManifest } from './modelProviderManifest';
export type { ProviderModelResolution } from './modelCatalog';
export { getResolvedProviderModel, getVisibleProviderModels, resolveModelContextWindow, resolveProviderModelSelection, } from './modelCatalog';
export { DirectOpenAICompatibleProviderIds, getModelProviderIdsByAdapterKind, getModelProviderOperationalManifest, type ModelProviderAdapterKind, type ModelProviderOperationalManifest, ModelProviderOperationalManifests, type ModelProviderValidationKind, OpenAICompatibleGatewayDefaultBaseURL, OpenRouterCompatibleProviderIds, } from './modelProviderManifest';
export interface ChatProviderPreset extends ModelProviderOperationalManifest {
    modelSuggestions: string[];
    defaultModel: string;
}
export declare const ModelProviderManifests: ChatProviderPreset[];
export declare const ChatProviderPresets: ChatProviderPreset[];
/** 注册当前进程已加载的 provider scripts；未注入的 provider 不进入任何产品配置。 */
export declare function registerProviderScriptManifests(manifests: readonly ProviderScriptManifest[]): void;
export declare function getModelProviderManifest(providerId: ChatProviderId): ChatProviderPreset;
export declare function getProviderModelLabel(providerId: ChatProviderId, model: string): string;
export declare function getChatProviderApiKeyEnv(providerId: ChatProviderId): string;
export declare function normalizeChatBaseURLValue(baseURL: string): string;
export declare function resolveChatBaseURL(config: Pick<ChatConfig, 'provider' | 'baseURL'>): string;
export declare const DefaultChatConfig: ChatConfig;
export declare function createDefaultProviderRuntimeConfigs(): AgentProviderRuntimeConfig[];
export declare function getDefaultProviderRuntimeConfig(providerId: ChatProviderId): AgentProviderRuntimeConfig;
//# sourceMappingURL=chat.d.ts.map
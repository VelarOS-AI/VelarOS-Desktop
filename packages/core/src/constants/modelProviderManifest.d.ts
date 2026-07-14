import type { ChatProviderId } from '@velaros/core/types';
export declare const AirJellyGatewayBaseURL = "https://airjelly-server-production.up.railway.app";
export declare const OpenAICompatibleGatewayDefaultBaseURL = "http://localhost:3001/v1";
export declare const OpenRouterCompatibleProviderIds: readonly ["openrouter"];
export declare const DirectOpenAICompatibleProviderIds: readonly ["xai", "qwen", "moonshot", "zhipu", "mistral", "minimax", "groq", "volcengine", "ollama", "lmstudio", "freellmapi"];
export type ModelProviderAdapterKind = 'openai-sdk' | 'openai-compatible' | 'anthropic-sdk' | 'google-sdk' | 'deepseek-sdk' | 'provider-script' | 'custom-js';
export type ModelProviderValidationKind = 'velar-managed' | 'openrouter-key' | 'openai-compatible-models' | 'anthropic-models' | 'google-models' | 'provider-script' | 'custom-adapter-source';
export interface ModelProviderOperationalManifest {
    id: ChatProviderId;
    label: string;
    defaultBaseURL: string;
    description: string;
    adapterKind: ModelProviderAdapterKind;
    validationKind: ModelProviderValidationKind;
    defaultApiKeyEnv?: string;
    defaultApiKey?: string;
    apiKeyOptional?: boolean;
    compatibilityNote?: string;
    enabledByDefault?: boolean;
    debugOnly?: boolean;
    baseURLConfigurable?: boolean;
    managedByCloud?: boolean;
}
export declare const ModelProviderOperationalManifests: readonly ModelProviderOperationalManifest[];
export declare function getModelProviderOperationalManifest(providerId: ChatProviderId): ModelProviderOperationalManifest;
export declare function getModelProviderIdsByAdapterKind(adapterKind: ModelProviderAdapterKind): ChatProviderId[];
//# sourceMappingURL=modelProviderManifest.d.ts.map
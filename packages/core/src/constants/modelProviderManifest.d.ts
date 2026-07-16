import type { ChatProviderId, ProviderScriptManifest } from '@velaros/core/types';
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
    providerScript?: ProviderScriptManifest;
}
export declare const ModelProviderOperationalManifests: ModelProviderOperationalManifest[];
export declare function getModelProviderOperationalManifest(providerId: ChatProviderId): ModelProviderOperationalManifest;
/** 用当前已加载脚本的 manifest 原子替换动态 provider；静态内置 provider 不允许被覆盖。 */
export declare function replaceProviderScriptOperationalManifests(manifests: readonly ProviderScriptManifest[]): void;
export declare function getModelProviderIdsByAdapterKind(adapterKind: ModelProviderAdapterKind): ChatProviderId[];
//# sourceMappingURL=modelProviderManifest.d.ts.map
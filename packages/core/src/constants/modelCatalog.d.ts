import '../extensions';
import type { ChatProviderId, ProviderScriptManifest } from '@velaros/core/types';
export { DirectOpenAICompatibleProviderIds, OpenRouterCompatibleProviderIds, } from './modelProviderManifest';
export declare const OpenRouterAutoModelId = "openrouter/auto";
export declare const OpenRouterFreeModelId = "openrouter/free";
export declare const VelarAutoModelId = "velar/auto";
export declare function isOpenRouterCompatibleProvider(providerId: ChatProviderId): boolean;
export declare function isDirectOpenAICompatibleProvider(providerId: ChatProviderId): boolean;
export declare const CustomModelProviderIds: readonly ["velar", "openrouter", "openai", "anthropic", "google", "deepseek", "xai", "qwen", "moonshot", "zhipu", "mistral", "minimax", "groq", "volcengine", "ollama", "lmstudio", "freellmapi", "custom"];
export interface ModelCapabilityProfile {
    quality: number;
    speed: number;
    efficiency: number;
    reasoning: number;
    reliability: number;
    classification: number;
    planning: number;
    scouting: number;
    coding: number;
    verification: number;
    synthesis: number;
}
export interface ProviderModelDefinition {
    id: string;
    contextWindow?: number;
    openAiOnly?: boolean;
}
export interface SharedProviderCatalog {
    provider: ChatProviderId;
    defaultModel: string;
    models: ProviderModelDefinition[];
}
export declare const SharedProviderCatalogs: SharedProviderCatalog[];
export declare const DefaultProviderModels: Record<ChatProviderId, string>;
/** 用已加载脚本声明的模型目录替换动态 provider 目录。 */
export declare function replaceProviderScriptCatalogs(manifests: readonly ProviderScriptManifest[]): void;
export declare const OpenAiOnlyModels: Set<string>;
export declare const KnownTeamModelCapabilityOverrides: Record<string, Partial<ModelCapabilityProfile>>;
export declare const KnownModelContextWindows: Map<string, number>;
export declare function resolveOpenRouterCompatibleModelContextWindow(model: string, provider?: LooseOptional<string>): Nullable<number>;
export interface ProviderModelResolution {
    model: string;
    didFallback: boolean;
}
export declare function getSharedProviderCatalog(providerId: ChatProviderId): SharedProviderCatalog;
export declare function getSharedProviderModels(providerId: ChatProviderId): string[];
export declare function getSharedProviderSuggestedModels(providerId: ChatProviderId): string[];
export declare function getVisibleProviderModels(providerId: ChatProviderId, models: string[]): string[];
export declare function resolveProviderModelSelection(providerId: ChatProviderId, currentModel?: string): ProviderModelResolution;
export declare function getResolvedProviderModel(providerId: ChatProviderId, currentModel?: string): string;
export declare function resolveModelContextWindow(model: string): number;
//# sourceMappingURL=modelCatalog.d.ts.map
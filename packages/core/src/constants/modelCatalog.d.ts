import '../extensions';
import type { ChatProviderId } from '@velaros/core/types';
export { DirectOpenAICompatibleProviderIds, OpenRouterCompatibleProviderIds, } from './modelProviderManifest';
export declare const AirJellyAutoModelId = "auto";
export declare const AirJellyAutoFallbackContextWindow = 200000;
export declare const AirJellyModelTierIds: readonly ["lite", "pro", "ultra"];
export type AirJellyModelTierId = (typeof AirJellyModelTierIds)[number];
export type AirJellyModelSelectionId = typeof AirJellyAutoModelId | AirJellyModelTierId;
export declare const AirJellyModelLabels: {
    readonly auto: "Auto";
    readonly lite: "Lite";
    readonly pro: "Pro";
    readonly ultra: "Ultra";
};
export declare const OpenRouterAutoModelId = "openrouter/auto";
export declare const OpenRouterFreeModelId = "openrouter/free";
export declare const VelarAutoModelId = "velar/auto";
export declare function isAirJellyModelTierId(value: unknown): value is AirJellyModelTierId;
export declare function getAirJellyModelLabel(model: string): string;
export declare function isOpenRouterCompatibleProvider(providerId: ChatProviderId): boolean;
export declare function isDirectOpenAICompatibleProvider(providerId: ChatProviderId): boolean;
export declare const CustomModelProviderIds: readonly ["velar", "openrouter", "openai", "anthropic", "google", "deepseek", "xai", "qwen", "moonshot", "zhipu", "mistral", "minimax", "groq", "volcengine", "ollama", "lmstudio", "freellmapi", "custom", "airjelly"];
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
export declare const OpenAiOnlyModels: Set<string>;
export declare const KnownTeamModelCapabilityOverrides: Record<string, Partial<ModelCapabilityProfile>>;
export declare const KnownModelContextWindows: Map<string, number>;
export declare function resolveOpenRouterCompatibleModelContextWindow(model: string, provider?: LooseOptional<string>): Nullable<number>;
export declare function resolveAirJellyAutoContextWindow(model: string, provider?: LooseOptional<string>): number;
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
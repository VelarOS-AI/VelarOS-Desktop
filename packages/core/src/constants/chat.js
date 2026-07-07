import '../extensions';
import { DefaultProviderModels, getResolvedProviderModel, getSharedProviderSuggestedModels, } from './modelCatalog';
import { ModelProviderOperationalManifests, } from './modelProviderManifest';
export { getResolvedProviderModel, getVisibleProviderModels, resolveModelContextWindow, resolveProviderModelSelection, } from './modelCatalog';
export { AirJellyGatewayBaseURL, DirectOpenAICompatibleProviderIds, getModelProviderIdsByAdapterKind, getModelProviderOperationalManifest, ModelProviderOperationalManifests, OpenAICompatibleGatewayDefaultBaseURL, OpenRouterCompatibleProviderIds, } from './modelProviderManifest';
export const ModelProviderManifests = ModelProviderOperationalManifests.map((manifest) => ({
    ...manifest,
    modelSuggestions: getSharedProviderSuggestedModels(manifest.id),
    defaultModel: getResolvedProviderModel(manifest.id, DefaultProviderModels[manifest.id] ?? getSharedProviderSuggestedModels(manifest.id).first),
}));
export const ChatProviderPresets = ModelProviderManifests;
const ModelProviderManifestMap = new Map(ModelProviderManifests.map((manifest) => [manifest.id, manifest]));
export function getModelProviderManifest(providerId) {
    return ModelProviderManifestMap.get(providerId) ?? ModelProviderManifests[0];
}
export function getChatProviderApiKeyEnv(providerId) {
    return getModelProviderManifest(providerId).defaultApiKeyEnv ?? '';
}
export function normalizeChatBaseURLValue(baseURL) {
    return baseURL.trim().endsWith('/') ? baseURL.trim().slice(0, -1) : baseURL.trim();
}
export function resolveChatBaseURL(config) {
    const raw = config.baseURL.isBlank
        ? getModelProviderManifest(config.provider).defaultBaseURL
        : config.baseURL;
    return normalizeChatBaseURLValue(raw);
}
const DefaultChatProviderId = 'airjelly';
export const DefaultChatConfig = {
    provider: DefaultChatProviderId,
    apiKey: '',
    baseURL: getModelProviderManifest(DefaultChatProviderId).defaultBaseURL,
    model: DefaultProviderModels[DefaultChatProviderId],
    systemPromptAppend: '',
};
export function createDefaultProviderRuntimeConfigs() {
    return ChatProviderPresets.map((preset) => ({
        provider: preset.id,
        enabled: preset.enabledByDefault ?? true,
        apiKey: preset.defaultApiKey ?? '',
        baseURL: preset.defaultBaseURL,
        defaultModel: preset.defaultModel,
    }));
}
export function getDefaultProviderRuntimeConfig(providerId) {
    const preset = getModelProviderManifest(providerId);
    return (createDefaultProviderRuntimeConfigs().find((config) => config.provider === preset.id) ?? {
        provider: preset.id,
        enabled: true,
        apiKey: preset.defaultApiKey ?? '',
        baseURL: preset.defaultBaseURL,
        defaultModel: preset.defaultModel,
    });
}
//# sourceMappingURL=chat.js.map
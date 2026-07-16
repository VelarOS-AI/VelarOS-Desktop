import '../extensions';
import { DefaultProviderModels, getResolvedProviderModel, getSharedProviderSuggestedModels, replaceProviderScriptCatalogs, } from './modelCatalog';
import { ModelProviderOperationalManifests, replaceProviderScriptOperationalManifests, } from './modelProviderManifest';
export { getResolvedProviderModel, getVisibleProviderModels, resolveModelContextWindow, resolveProviderModelSelection, } from './modelCatalog';
export { DirectOpenAICompatibleProviderIds, getModelProviderIdsByAdapterKind, getModelProviderOperationalManifest, ModelProviderOperationalManifests, OpenAICompatibleGatewayDefaultBaseURL, OpenRouterCompatibleProviderIds, } from './modelProviderManifest';
function createModelProviderManifests() {
    return ModelProviderOperationalManifests.map((manifest) => ({
        ...manifest,
        modelSuggestions: getSharedProviderSuggestedModels(manifest.id),
        defaultModel: getResolvedProviderModel(manifest.id, DefaultProviderModels[manifest.id] ?? getSharedProviderSuggestedModels(manifest.id).first),
    }));
}
export const ModelProviderManifests = createModelProviderManifests();
export const ChatProviderPresets = ModelProviderManifests;
const ModelProviderManifestMap = new Map(ModelProviderManifests.map((manifest) => [manifest.id, manifest]));
/** 注册当前进程已加载的 provider scripts；未注入的 provider 不进入任何产品配置。 */
export function registerProviderScriptManifests(manifests) {
    replaceProviderScriptCatalogs(manifests);
    replaceProviderScriptOperationalManifests(manifests);
    const next = createModelProviderManifests();
    ModelProviderManifests.splice(0, ModelProviderManifests.length, ...next);
    ModelProviderManifestMap.clear();
    ModelProviderManifests.forEach((manifest) => {
        ModelProviderManifestMap.set(manifest.id, manifest);
    });
}
export function getModelProviderManifest(providerId) {
    return ModelProviderManifestMap.get(providerId) ?? ModelProviderManifests[0];
}
export function getProviderModelLabel(providerId, model) {
    return (getModelProviderManifest(providerId).providerScript?.models.find((entry) => entry.id === model)
        ?.label ?? model);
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
const DefaultChatProviderId = 'velar';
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
        providerScript: preset.providerScript,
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
        providerScript: preset.providerScript,
    });
}
//# sourceMappingURL=chat.js.map
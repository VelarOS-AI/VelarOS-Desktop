import { createDefaultProviderRuntimeConfigs } from '@velaros/core/constants/chat';
import { createDefaultTeamModelMatrix } from '@velaros/core/constants/team';
export const DefaultSessionAutoMemoryEnabled = false;
function createDefaultAuxiliaryModelConfigs() {
    return {
        thinkingTranslation: {
            provider: 'chat-config',
            model: '',
        },
        gitCommitMessage: {
            provider: 'chat-config',
            model: '',
        },
        memoryChatDraft: {
            provider: 'chat-config',
            model: '',
        },
        memoryCuration: {
            provider: 'chat-config',
            model: '',
        },
        memoryRelevance: {
            provider: 'chat-config',
            model: '',
        },
        subAgentGuidanceRelay: {
            provider: 'chat-config',
            model: '',
        },
        sessionHandoffBrief: {
            provider: 'chat-config',
            model: '',
        },
    };
}
export const DefaultSystemConfig = {
    thinkingDepth: 'balanced',
    reasoningLanguage: 'auto',
    autoTranslateThinking: false,
    defaultEditor: 'velaros-light',
    teamModelMatrix: createDefaultTeamModelMatrix(),
    disabledToolNames: [],
    projectDiscovery: {
        scanRoots: [],
        maxDepth: 5,
        excludeNames: [],
    },
    git: {
        githubToken: '',
        privateKeyPath: '',
        sshKeyPath: '',
    },
    prompt: {
        segmentOverrides: [],
    },
    providerRuntimeConfigs: createDefaultProviderRuntimeConfigs(),
    openRouter: {
        useFreeModelsForDebug: false,
    },
    memoryEmbedding: {
        provider: 'auto',
        model: '',
    },
    contextSummarizer: {
        provider: 'chat-config',
        model: '',
    },
    auxiliaryModels: createDefaultAuxiliaryModelConfigs(),
    browser: {
        searchEngine: 'google',
        automationMode: 'webview',
    },
    appResourcePlugins: {
        disabled: [],
    },
    advancedRuntime: {
        runProfileOverride: 'auto',
        autoMemoryEnabled: false,
        maxConcurrentSubAgents: 4,
        workspaceSandboxEnabled: false,
        systemNotificationsEnabled: false,
        systemNotificationsPermissionStatus: 'unknown',
        permissionConfirmationMode: 'standard-open',
    },
};
export const DefaultRendererPreferences = {
    locale: 'zh-CN',
    debugFeaturesEnabled: false,
    showTranslationKeys: false,
    primaryColor: '#111111',
};
export const ConfigKey = {
    CHAT: 'chat',
    SYSTEM: 'system',
};
//# sourceMappingURL=config.js.map

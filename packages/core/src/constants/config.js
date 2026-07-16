import { createDefaultProviderRuntimeConfigs } from '@velaros/core/constants/chat';
import { createDefaultTeamModelMatrix } from '@velaros/core/constants/team';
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
        subAgentGuidanceRelay: {
            provider: 'chat-config',
            model: '',
        },
        sessionHandoffBrief: {
            provider: 'chat-config',
            model: '',
        },
        chatSuggestions: {
            provider: 'chat-config',
            model: '',
            enabled: true,
        },
        // 编辑器 Tab 内联补全。默认沿用主聊天服务商与密钥；model 留空表示自动挑该服务商下更快的补全型号。
        editorTabCompletion: {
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
    knowledgeEmbedding: {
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
    memory: {
        enabled: true,
        backgroundGrowthEnabled: true,
        allowBatteryGrowth: false,
        automaticDeepRecallEnabled: true,
        capture: {
            chat: true,
            workspace: true,
            computerUse: true,
            execution: true,
        },
    },
    advancedRuntime: {
        runProfileOverride: 'auto',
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
    primaryColor: '#333366',
};
export const ConfigKey = {
    CHAT: 'chat',
    SYSTEM: 'system',
};
//# sourceMappingURL=config.js.map
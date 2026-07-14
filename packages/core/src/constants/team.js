export const ThinkingDepthOrder = ['fast', 'balanced', 'deep'];
export const TeamWorkerOrder = [
    'intake',
    'planner',
    'scout',
    'browser',
    'executor',
    'coder',
    'verifier',
    'synthesizer',
];
export const DefaultOpenRouterAllowedModelsByWorker = {
    intake: ['deepseek/*', 'stepfun/*flash*', 'z-ai/glm-*'],
    planner: [
        'anthropic/claude-*',
        'openai/gpt-5*',
        'google/gemini-*pro*',
        'deepseek/*r1*',
        'qwen/*thinking*',
        'moonshotai/*thinking*',
    ],
    scout: ['google/gemini-*pro*', 'anthropic/claude-*', 'deepseek/*', 'moonshotai/*thinking*'],
    browser: ['google/gemini-*', 'anthropic/claude-*', 'deepseek/*'],
    executor: ['deepseek/*', 'minimax/*', 'z-ai/glm-*'],
    coder: ['qwen/*coder*', 'openai/gpt-oss-*', 'deepseek/*', 'anthropic/claude-*'],
    verifier: [
        'deepseek/*r1*',
        'qwen/*thinking*',
        'moonshotai/*thinking*',
        'anthropic/claude-*',
    ],
    synthesizer: ['anthropic/claude-*', 'deepseek/*', 'moonshotai/kimi-*', 'z-ai/glm-*'],
};
function createWorkerConfig(workerType, provider, model = '', allowedModels = DefaultOpenRouterAllowedModelsByWorker[workerType]) {
    return {
        provider,
        model,
        allowedModels: [...allowedModels],
    };
}
function createStrategyConfig(overrides) {
    const defaults = {
        intake: createWorkerConfig('intake', 'chat-config'),
        planner: createWorkerConfig('planner', 'auto'),
        scout: createWorkerConfig('scout', 'auto'),
        browser: createWorkerConfig('browser', 'auto'),
        executor: createWorkerConfig('executor', 'chat-config'),
        coder: createWorkerConfig('coder', 'chat-config'),
        verifier: createWorkerConfig('verifier', 'chat-config'),
        synthesizer: createWorkerConfig('synthesizer', 'auto'),
    };
    TeamWorkerOrder.forEach((workerType) => {
        const override = overrides[workerType];
        if (!override)
            return;
        defaults[workerType] = {
            ...defaults[workerType],
            ...override,
        };
    });
    return defaults;
}
export function createDefaultTeamModelMatrix() {
    return {
        fast: createStrategyConfig({
            intake: { provider: 'chat-config' },
            planner: { provider: 'chat-config' },
            scout: { provider: 'chat-config' },
            browser: { provider: 'chat-config' },
            executor: { provider: 'chat-config' },
            coder: { provider: 'chat-config' },
            verifier: { provider: 'chat-config' },
            synthesizer: { provider: 'chat-config' },
        }),
        balanced: createStrategyConfig({}),
        deep: createStrategyConfig({
            intake: { provider: 'chat-config' },
            planner: { provider: 'auto' },
            scout: { provider: 'auto' },
            browser: { provider: 'auto' },
            executor: { provider: 'chat-config' },
            coder: { provider: 'chat-config' },
            verifier: { provider: 'auto' },
            synthesizer: { provider: 'auto' },
        }),
    };
}
//# sourceMappingURL=team.js.map
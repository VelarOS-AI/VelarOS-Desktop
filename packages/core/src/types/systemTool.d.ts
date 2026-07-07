import type { WorkspaceCommandResult } from './workspace';
export type SystemToolAvailabilityState = 'unknown' | 'available' | 'missing' | 'installed';
export interface SystemToolInstallAlternative {
    id: string;
    label: {
        'zh-CN': string;
        'en-US': string;
    };
    description: {
        'zh-CN': string;
        'en-US': string;
    };
    draft: {
        'zh-CN': string;
        'en-US': string;
    };
}
export interface SystemToolPromptHint {
    toolId: string;
    label: string;
    commands: string[];
    availableCommand: string;
    path: Nullable<string>;
    prompt: string;
}
export interface SystemToolInstallSuggestion {
    id: string;
    toolId: string;
    label: string;
    command: string;
    packageName: string;
    reason: string;
    installCommand: Nullable<string>;
    installAvailable: boolean;
    detectedAt: number;
    triggeredBy: {
        scope: 'workspace' | 'system';
        command: string;
    };
    alternatives?: SystemToolInstallAlternative[];
}
export interface SystemToolInstallSuggestionBlock {
    type: 'system-tool-install-suggestion';
    suggestion: SystemToolInstallSuggestion;
}
export interface SystemToolInstallRequest {
    suggestionId: string;
}
export interface SystemToolInstallResult {
    suggestion: SystemToolInstallSuggestion;
    installCommand: Nullable<string>;
    commandResult: Nullable<WorkspaceCommandResult>;
    installed: boolean;
    path: Nullable<string>;
    message: string;
}
//# sourceMappingURL=systemTool.d.ts.map
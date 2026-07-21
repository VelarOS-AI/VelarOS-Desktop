export type AppResourcePluginId = 'codegraph' | 'markitdown' | 'cloakbrowser' | 'computeruse' | 'whisper' | 'web-agent-bridge' | 'airjelly-injector';
export type AppResourcePluginCategory = 'code-intelligence' | 'document' | 'browser' | 'desktop-control' | 'speech' | 'internal-connector';
export type AppResourcePluginAudience = 'public' | 'official' | 'authorized';
export type AppResourcePluginStatus = 'available' | 'disabled' | 'fallback' | 'missing';
export type AppResourcePluginInstallSource = 'app-resource' | 'node-package' | 'user-data' | 'not-installed';
export type AppResourcePluginCapabilityStatus = 'available' | 'fallback' | 'disabled';
export interface AppResourcePluginRuntime {
    packageRoot?: string;
    command?: string;
    moduleEntry?: string;
    version?: string;
}
export interface AppResourcePluginCapability {
    id: string;
    status: AppResourcePluginCapabilityStatus;
    reason?: string;
}
export type AppResourcePluginInstallPhase = 'downloading' | 'verifying' | 'extracting' | 'activating' | 'failed';
export interface AppResourcePluginInstallState {
    phase: AppResourcePluginInstallPhase;
    /** 0-100，仅 downloading 且已知总大小时存在。 */
    percent?: number;
    error?: string;
}
export interface AppResourcePluginRecord {
    id: AppResourcePluginId;
    category: AppResourcePluginCategory;
    status: AppResourcePluginStatus;
    installed: boolean;
    /** 已安装时是否被用户启用；未安装恒为 false。 */
    enabled: boolean;
    installSource: AppResourcePluginInstallSource;
    canInstall: boolean;
    fallbackAvailable: boolean;
    fallbackReason?: string;
    missingReason?: string;
    audience: AppResourcePluginAudience;
    publisher: string;
    /** 上游开源项目主页；内部官方插件没有公开上游。 */
    upstreamUrl?: string;
    install?: AppResourcePluginInstallState;
    runtime?: AppResourcePluginRuntime;
    capabilities: AppResourcePluginCapability[];
}
export interface AppResourcePluginCatalog {
    generatedAt: number;
    plugins: AppResourcePluginRecord[];
}
//# sourceMappingURL=appResourcePlugin.d.ts.map

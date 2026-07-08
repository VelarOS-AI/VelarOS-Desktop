import type { ChatConfig, RendererPreferences, SystemConfig } from '@velaros/core/types';
export declare const DefaultSessionAutoMemoryEnabled = false;
export declare const DefaultSystemConfig: SystemConfig;
export declare const DefaultRendererPreferences: RendererPreferences;
export interface AppConfigMap {
    chat: ChatConfig;
    system: SystemConfig;
}
export declare const ConfigKey: {
    readonly CHAT: "chat";
    readonly SYSTEM: "system";
};
export type ConfigKeyValue = keyof AppConfigMap;
//# sourceMappingURL=config.d.ts.map

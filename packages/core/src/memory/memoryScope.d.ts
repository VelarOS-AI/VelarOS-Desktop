import { MemoryKinds } from '../constants/storage';
import { WorkspaceSpaceKind } from '../constants/workspaceSpaces';
/**
 * 记忆作用域 id（序列化字符串）——空间自然实体的归集键，取代旧的
 * session / workspaceContextId 作用域轴。跨会话共享、按实体/相关性召回。
 *
 * - `global`         —— 跨一切（preference/feedback/reference 等全局类型）
 * - `project:<root>` —— project 空间，按项目根聚
 * - `site:<origin>`  —— browser 空间，按站点 origin 聚
 * - `system`         —— system 空间共享池，靠相关性召回（taskKey 仅可选聚类标签）
 */
export type MemoryScopeId = string;
export declare const GLOBAL_MEMORY_SCOPE = "global";
export declare const SYSTEM_MEMORY_SCOPE = "system";
type MemoryKind = (typeof MemoryKinds)[keyof typeof MemoryKinds];
/** 全局类型：无论在哪个空间保存都归 `global`，跨空间可见。 */
export declare function isGlobalMemoryKind(kind: MemoryKind): boolean;
/** project 空间 scope：`project:<root>`；无根回退 system 池。 */
export declare function buildProjectMemoryScope(root: LooseOptional<string>): MemoryScopeId;
/** browser 空间 scope：`site:<origin>`；无 origin 回退 system 池。 */
export declare function buildSiteMemoryScope(origin: LooseOptional<string>): MemoryScopeId;
/**
 * 由当前空间 + 实体键派生 scopeId。声明式 space 优先，缺省回退运行态推断
 * （与 AgentSurfaceProfile.resolveActiveWorkspaceSpace 判定顺序一致）。
 * 空间实体键缺失（如 project 无根 / browser 无 origin）时回退 `system` 共享池。
 */
export declare function resolveActiveMemoryScope(input: {
    space?: LooseOptional<WorkspaceSpaceKind>;
    browserModeActive?: boolean;
    browserSiteUrl?: LooseOptional<string>;
    activeProjectRoot?: LooseOptional<string>;
}): MemoryScopeId;
export {};
//# sourceMappingURL=memoryScope.d.ts.map
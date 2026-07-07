import { MemoryKinds } from '../constants/storage';
import { WorkspaceSpaceKind } from '../constants/workspaceSpaces';
export const GLOBAL_MEMORY_SCOPE = 'global';
export const SYSTEM_MEMORY_SCOPE = 'system';
const GlobalMemoryKindSet = new Set([
    MemoryKinds.PREFERENCE,
    MemoryKinds.FEEDBACK,
    MemoryKinds.REFERENCE,
]);
/** 全局类型：无论在哪个空间保存都归 `global`，跨空间可见。 */
export function isGlobalMemoryKind(kind) {
    return GlobalMemoryKindSet.has(kind);
}
/** project 空间 scope：`project:<root>`；无根回退 system 池。 */
export function buildProjectMemoryScope(root) {
    const normalized = root?.trim();
    return normalized ? `project:${normalized}` : SYSTEM_MEMORY_SCOPE;
}
/** browser 空间 scope：`site:<origin>`；无 origin 回退 system 池。 */
export function buildSiteMemoryScope(origin) {
    const normalized = origin?.trim();
    return normalized ? `site:${normalized}` : SYSTEM_MEMORY_SCOPE;
}
function safeOrigin(url) {
    const raw = url?.trim();
    if (!raw)
        return '';
    try {
        return new URL(raw).origin;
    }
    catch {
        return '';
    }
}
/**
 * 由当前空间 + 实体键派生 scopeId。声明式 space 优先，缺省回退运行态推断
 * （与 AgentSurfaceProfile.resolveActiveWorkspaceSpace 判定顺序一致）。
 * 空间实体键缺失（如 project 无根 / browser 无 origin）时回退 `system` 共享池。
 */
export function resolveActiveMemoryScope(input) {
    const space = input.space ??
        (input.browserModeActive
            ? WorkspaceSpaceKind.Browser
            : input.activeProjectRoot?.trim()
                ? WorkspaceSpaceKind.Project
                : WorkspaceSpaceKind.System);
    switch (space) {
        case WorkspaceSpaceKind.Browser:
            return buildSiteMemoryScope(safeOrigin(input.browserSiteUrl));
        case WorkspaceSpaceKind.Project:
            return buildProjectMemoryScope(input.activeProjectRoot);
        case WorkspaceSpaceKind.System:
        default:
            return SYSTEM_MEMORY_SCOPE;
    }
}
//# sourceMappingURL=memoryScope.js.map
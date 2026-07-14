export declare const WorkspaceRootSource: {
    readonly Project: "project";
};
export type WorkspaceRootSource = typeof WorkspaceRootSource[keyof typeof WorkspaceRootSource];
/**
 * 工作区分类的后端语意锚点——聊天页运行模式的脊柱，全链路按它分派：
 * - system：日常任务与轻量编码（无绑定目标，成员按序号区分）
 * - project：项目开发（成员身份 = 绑定的项目根目录）
 * - browser：浏览器自动化（成员身份 = 受控浏览器当前网址）
 *
 * 接入新工作区分类的固定清单（值不可改，前端文案只改 i18n）：
 * 1. 本文件加枚举值；
 * 2. toolSpacePolicy.ts：加 scope 并声明各工具分类在新空间的 base/extension/denied 规则；
 * 3. 主进程 AgentSurfaceProfile / resolveActiveWorkspaceSpace：声明该空间的运行面与判定优先级；
 * 4. 会话层（chatSessionFactories / chatSessionPersistence / useChatSessionActions）：
 *    声明成员身份键（无 / 路径 / URL / 其他）、创建流程与复用去重规则；
 * 5. 前端 workspaceSpaceDescriptors.ts（label/hint + ORDER）与 WorkspaceSpaceIcon.tsx 各加一项；
 * 6. chatSpaceSwitcherModel.ts / ChatSpaceSwitcher.tsx：补该空间的分段与成员枚举（当前三段硬编码，
 *    第四个空间落地时优先泛化为按 WORKSPACE_SPACE_ORDER 迭代）。
 */
export declare const WorkspaceSpaceKind: {
    readonly Project: "project";
    readonly Browser: "browser";
    readonly System: "system";
};
export type WorkspaceSpaceKind = typeof WorkspaceSpaceKind[keyof typeof WorkspaceSpaceKind];
export declare function isProjectWorkspaceRootSource(source: unknown): source is typeof WorkspaceRootSource.Project;
//# sourceMappingURL=workspaceSpaces.d.ts.map
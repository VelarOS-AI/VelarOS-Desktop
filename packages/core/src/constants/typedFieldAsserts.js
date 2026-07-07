import { AppError } from '../error';
import { isString } from '../typeGuards';
import { WorkspaceSpaceKind } from './workspaceSpaces';
function createTypedEnumAsserts(values, defaultFieldName) {
    const allowed = new Set(values);
    function is(value) {
        return isString(value) && allowed.has(value);
    }
    function assert(value, field = defaultFieldName) {
        if (is(value))
            return value;
        throw new AppError('VALIDATION', `无效的 ${field}：${String(value)}`);
    }
    function parseOptional(value, field = defaultFieldName) {
        if (!isPresent(value))
            return undefined;
        return assert(value, field);
    }
    function resolve(value, fallback, field = defaultFieldName) {
        return parseOptional(value, field) ?? fallback;
    }
    return { values, is, assert, parseOptional, resolve };
}
const ThinkingDepthValues = ['fast', 'balanced', 'deep'];
const thinkingDepthField = createTypedEnumAsserts(ThinkingDepthValues, 'thinkingDepth');
const ReasoningLevelValues = ['off', 'low', 'medium', 'high', 'ultra'];
const reasoningLevelField = createTypedEnumAsserts(ReasoningLevelValues, 'reasoningLevel');
/** 把 Composer 的 5 档思考力度映射到团队 3 档 ThinkingDepth（用于 prompt 段/编码追踪等既有运行时消费方）。 */
function reasoningLevelToThinkingDepth(level) {
    switch (level) {
        case 'off':
        case 'low':
            return 'fast';
        case 'high':
        case 'ultra':
            return 'deep';
        default:
            return 'balanced';
    }
}
const StoredChatSessionKindValues = [
    'chat',
    'memory',
];
const storedChatSessionKindField = createTypedEnumAsserts(StoredChatSessionKindValues, 'sessionKind');
const RunProfileIdValues = ['tiny', 'compact', 'balanced', 'expanded'];
const runProfileIdField = createTypedEnumAsserts(RunProfileIdValues, 'runProfile');
const RunProfileSelectionIdValues = [
    'auto',
    ...RunProfileIdValues,
];
const runProfileSelectionIdField = createTypedEnumAsserts(RunProfileSelectionIdValues, 'runProfile');
const ToolSurfaceProfileIdValues = ['preset', 'guided', 'direct', 'expert'];
const toolSurfaceProfileIdField = createTypedEnumAsserts(ToolSurfaceProfileIdValues, 'toolSurfaceProfile');
const WorkspaceSpaceKindValues = [
    WorkspaceSpaceKind.System,
    WorkspaceSpaceKind.Project,
    WorkspaceSpaceKind.Browser,
];
const workspaceSpaceKindField = createTypedEnumAsserts(WorkspaceSpaceKindValues, 'space');
const SubAgentTypeIdValues = [
    'explore',
    'edit',
    'verify',
    'general',
    'browser',
    'shell',
    'review',
    'ci',
    'experiment',
    'office',
    'recipe',
    'memory',
];
const subAgentTypeIdField = createTypedEnumAsserts(SubAgentTypeIdValues, 'subAgentType');
const { is: isThinkingDepth, assert: assertThinkingDepth, parseOptional: parseOptionalThinkingDepth, resolve: resolveThinkingDepth, } = thinkingDepthField;
const { is: isReasoningLevel, assert: assertReasoningLevel, parseOptional: parseOptionalReasoningLevel, resolve: resolveReasoningLevel, } = reasoningLevelField;
const { is: isStoredChatSessionKind, assert: assertStoredChatSessionKind, parseOptional: parseOptionalStoredChatSessionKind, resolve: resolveStoredChatSessionKind, } = storedChatSessionKindField;
const { is: isRunProfileId, assert: assertRunProfileId, parseOptional: parseOptionalRunProfileId, resolve: resolveRunProfileId, } = runProfileIdField;
const { is: isRunProfileSelectionId, assert: assertRunProfileSelectionId, parseOptional: parseOptionalRunProfileSelectionId, resolve: resolveRunProfileSelectionId, } = runProfileSelectionIdField;
const { is: isToolSurfaceProfileId, assert: assertToolSurfaceProfileId, parseOptional: parseOptionalToolSurfaceProfileId, resolve: resolveToolSurfaceProfileId, } = toolSurfaceProfileIdField;
const { is: isWorkspaceSpaceKind, assert: assertWorkspaceSpaceKind, parseOptional: parseOptionalWorkspaceSpaceKind, resolve: resolveWorkspaceSpaceKind, } = workspaceSpaceKindField;
const { is: isSubAgentTypeId, assert: assertSubAgentTypeId, parseOptional: parseOptionalSubAgentTypeId, resolve: resolveSubAgentTypeId, } = subAgentTypeIdField;
/** 校验 prompt feature 数组元素为非空字符串；未知 id 由上层 feature manifest 再过滤。 */
function assertChatPromptFeatureIds(value, field = 'promptFeatures') {
    if (!isPresent(value))
        return [];
    if (!isArray(value)) {
        throw new AppError('VALIDATION', `无效的 ${field}：必须是数组`);
    }
    return value.map((entry, index) => {
        if (!isString(entry) || entry.isBlank) {
            throw new AppError('VALIDATION', `无效的 ${field}[${index}]：${String(entry)}`);
        }
        return entry;
    });
}
export { assertChatPromptFeatureIds, assertReasoningLevel, assertRunProfileId, assertRunProfileSelectionId, assertStoredChatSessionKind, assertSubAgentTypeId, assertThinkingDepth, assertToolSurfaceProfileId, assertWorkspaceSpaceKind, createTypedEnumAsserts, isReasoningLevel, isRunProfileId, isRunProfileSelectionId, isStoredChatSessionKind, isSubAgentTypeId, isThinkingDepth, isToolSurfaceProfileId, isWorkspaceSpaceKind, parseOptionalReasoningLevel, parseOptionalRunProfileId, parseOptionalRunProfileSelectionId, parseOptionalStoredChatSessionKind, parseOptionalSubAgentTypeId, parseOptionalThinkingDepth, parseOptionalToolSurfaceProfileId, parseOptionalWorkspaceSpaceKind, reasoningLevelToThinkingDepth, ReasoningLevelValues, resolveReasoningLevel, resolveRunProfileId, resolveRunProfileSelectionId, resolveStoredChatSessionKind, resolveSubAgentTypeId, resolveThinkingDepth, resolveToolSurfaceProfileId, resolveWorkspaceSpaceKind, RunProfileIdValues, RunProfileSelectionIdValues, StoredChatSessionKindValues, SubAgentTypeIdValues, ThinkingDepthValues, ToolSurfaceProfileIdValues, WorkspaceSpaceKindValues, };
//# sourceMappingURL=typedFieldAsserts.js.map
import type { WorkspaceSpaceKind } from '../constants/workspaceSpaces';
import type { ChatContextEvidenceRecord, ChatRuntimeEvent, StreamReconnectingPayload } from './chatRuntime';
import type { ExecutionTaskExecutionAdvice, ExecutionTaskPlanStep, ExecutionTaskPlanStepStatus, ExecutionTaskRecord, ExecutionTaskStatus } from './execution';
import type { RunProfileId, RunProfileSelectionId } from './runProfile';
import type { SessionLineageContext } from './storage';
import type { SubAgentTaskResult } from './subAgentTask';
import type { AgentDelegationContract, AgentRoleExpectedOutputKind, AgentRoleId, AppLocale, ChatProviderId, ModelRequestPolicy, PermissionConfirmationMode, ProviderCapabilityKind, ToolApprovalRiskLevel, WorkflowType } from './system';
import type { PlanTaskDagContract, ReasoningLevel, TeamExecutionPhase, TeamModelMatrix, ThinkingDepth, WorkspaceTaskTarget } from './team';
import type { ToolCategoryId, ToolPermission, ToolSurfaceProfileId, UserActionCard } from './tool';
export type { RunProfileId, RunProfileSelectionId } from './runProfile';
export interface DebugModelMessage {
    role: string;
    content: unknown;
}
export type ChatPromptFeatureId = 'plan' | 'proposal' | 'office' | 'office-document' | 'office-spreadsheet' | 'office-presentation' | 'office-pdf-convert' | 'office-pdf-edit' | 'office-latex-pdf' | 'computer-use' | 'html-artifact' | 'workbench-editor' | 'widget';
/** 迁移期字段已清空；新场景只使用 AgentSurfaceId。 */
export type AgentDeveloperContext = never;
export type AgentSurfaceId = 'chat' | 'workbench-ai' | 'browser-control' | 'scheduled-task';
export interface PromptSegmentTrace {
    id: string;
    label?: string;
    stability: 'stable' | 'dynamic';
    source: string;
    priority: number;
    text: string;
}
export interface SkippedPromptSegmentTrace {
    id: string;
    label?: string;
    stability: 'stable' | 'dynamic';
    source: string;
    priority: number;
    reason: string;
}
export type RecalledMemoryTraceSource = 'project' | 'task' | 'session';
export interface RecalledMemoryTrace {
    id: string;
    kind: string;
    title: string;
    summary: string;
    excerpt: string;
    source: string;
    sourceRole: RecalledMemoryTraceSource;
    tags: string[];
    updatedAt: number;
    score?: LooseOptional<number>;
}
export interface RunProfileBudget {
    maxToolCount: Nullable<number>;
    maxSystemPromptChars: Nullable<number>;
    /**
     * 本轮直接暴露给模型的工具 `JSON Schema` 总字节上限（含 `name`/`description`/`wrapper`）。
     * 作为“工具换页”的硬天花板：工具空间先按每个工具的实际 `schema` 占用做驻留集选择，
     * `maxToolCount` 只作为带容错的软护栏。
     * 为 `null` 表示不施加字节预算并退回 `maxToolCount` 裁剪。
     * 仅当调用方提供各工具的 `schema` 字节实测时才会生效。
     */
    maxToolSchemaChars: Nullable<number>;
}
export interface RunProfileDefaults {
    thinkingDepth: ThinkingDepth;
    toolSurfaceProfile: ToolSurfaceProfileId;
    modelRequestPolicy: ModelRequestPolicy;
}
export interface RunProfileDefinition {
    id: RunProfileId;
    label: string;
    description: string;
    budget: RunProfileBudget;
    defaults: RunProfileDefaults;
    automaticToolCategories: readonly ToolCategoryId[];
}
export interface RunProfileRuntimePolicy {
    requested: RunProfileSelectionId;
    profile: RunProfileId;
    reason: string;
    contextWindow: number;
    defaults: RunProfileDefaults;
    budget: RunProfileBudget;
}
export interface ToolSchemaTelemetryPayload {
    currentProfile: ToolSurfaceProfileId;
    baselineProfile: ToolSurfaceProfileId;
    currentSerializedChars: number;
    baselineSerializedChars: number;
    savedChars: number;
    overheadChars: number;
    savedPercent: number;
    currentEstimatedTokens: number;
    baselineEstimatedTokens: number;
    savedTokens: number;
}
export interface RunProfileTelemetryPayload {
    profile: RunProfileId;
    reason: string;
    contextWindow: Nullable<number>;
    maxToolCount: Nullable<number>;
    maxSystemPromptChars: Nullable<number>;
    baseAllowedToolCount: number;
    exposedToolCount: number;
    droppedToolCount: number;
    droppedTools: string[];
    systemPromptChars: number;
    promptTrimmedSegmentCount: number;
}
export type AgentContextPhase = 'bootstrap' | 'operational';
export type AgentContextPhaseReason = 'initial-interactive-request' | 'continued-provider-loop' | 'existing-conversation-history' | 'missing-user-request' | 'scheduled-task' | 'unattended-execution' | 'goal-mode' | 'selected-skill' | 'selected-capability' | 'active-context' | 'pure-chat';
export interface AgentContextPhaseTelemetryPayload {
    phase: AgentContextPhase;
    reason: AgentContextPhaseReason;
    systemPromptChars: number;
    allowedToolCount: number;
    toolSchemaChars: number;
    estimatedToolSchemaTokens: number;
}
export interface TurnPlanningTelemetryPayload {
    turn: number;
    runProfile: RunProfileId;
    cacheHit: boolean;
    signature: string;
    durationMs: number;
    categoryListCalls: number;
    schemaEstimateCalls: number;
    runtimeToolCategoryCount: number;
    allocatorCatalogCategoryCount: number;
    visibleEnabledCategoryCount: number;
    toolSchemaCandidateCount: number;
    estimatedToolSchemaChars: number;
    toolSchemaBudgetScale: number;
    residentToolCount: number;
    droppedToolCount: number;
    expiredToolNameLeases: string[];
    categorySummary: Array<{
        id: ToolCategoryId;
        toolCount: number;
    }>;
}
export interface ToolAllocatorTelemetryPayload {
    advisorCalled: boolean;
    advisorMessage: Nullable<string>;
    advisorError: Nullable<string>;
    fuseTripped: boolean;
    fuseMessage: Nullable<string>;
    grantedCategoryIds: ToolCategoryId[];
    grantedToolCount: number;
    deniedRequests: Array<{
        operation: string;
        categoryId: ToolCategoryId;
        code: string;
        message: string;
    }>;
    enableToolsPerSession: number;
    dedupeHitCount: number;
    invisibleToolCallCount: number;
    confirmCardsPerSession: number;
    toolsBlockCacheInvalidationRate: Nullable<number>;
    turnsPerCompletedTask: Nullable<number>;
}
export type ToolLayerTelemetryMetrics = Pick<ToolAllocatorTelemetryPayload, 'enableToolsPerSession' | 'dedupeHitCount' | 'invisibleToolCallCount' | 'confirmCardsPerSession' | 'toolsBlockCacheInvalidationRate' | 'turnsPerCompletedTask'>;
export type ControlPlaneLedgerSource = 'intent' | 'capability' | 'context' | 'prompt' | 'recovery' | 'verification';
export interface ControlPlaneLedgerEntry {
    id: string;
    source: ControlPlaneLedgerSource;
    action: string;
    reason: string;
    details?: Record<string, unknown>;
}
export interface AgentTurnRouteIdentity {
    roleId: Nullable<AgentRoleId>;
    workflowType: Nullable<WorkflowType>;
    expectedOutput: Nullable<AgentRoleExpectedOutputKind>;
}
export interface StreamTurnContextPayload {
    kind: 'turn-context';
    turn: number;
    roleId: AgentRoleId;
    roleLabel: string;
    roleDescription: string;
    workflowType: WorkflowType;
    roleExpectedOutput: AgentRoleExpectedOutputKind;
    activeSkillMarkdown: string;
    roleRouteNote: string;
    roleRuntimeModel: LooseOptional<{
        provider: ChatProviderId;
        /** 用户/路由层选择的模型或档位。 */
        model: string;
        /** 实际 provider 请求使用的底层模型；注入式网关可把逻辑档位解析成真实模型。 */
        providerModel?: LooseOptional<string>;
        contextWindow?: LooseOptional<number>;
        resolutionSource: 'provider-pool' | 'chat-config';
        resolutionTrace: Array<{
            provider: ChatProviderId;
            /** 用户/路由层候选模型或档位。 */
            model: string;
            /** 选中后实际 provider 请求使用的底层模型。 */
            providerModel?: LooseOptional<string>;
            status: 'selected' | 'skipped';
            reason?: LooseOptional<string>;
        }>;
        fallbackReason?: LooseOptional<string>;
    }>;
    systemPrompt: string;
    devEnvironmentContext: Nullable<string>;
    stableCutoff: number;
    promptSegments: PromptSegmentTrace[];
    skippedPromptSegments: SkippedPromptSegmentTrace[];
    recalledMemories: RecalledMemoryTrace[];
    messages: DebugModelMessage[];
    allowedTools: string[];
    enabledToolCategories: ToolCategoryId[];
    contextPhaseTelemetry: AgentContextPhaseTelemetryPayload;
    toolSchemaTelemetry?: LooseOptional<ToolSchemaTelemetryPayload>;
    runProfileTelemetry?: LooseOptional<RunProfileTelemetryPayload>;
    toolAllocatorTelemetry?: LooseOptional<ToolAllocatorTelemetryPayload>;
    turnPlanningTelemetry?: LooseOptional<TurnPlanningTelemetryPayload>;
    controlPlaneLedger?: ControlPlaneLedgerEntry[];
}
export interface StreamAssistantRawPayload {
    kind: 'assistant-raw';
    turn: number;
    content: unknown;
}
export type StreamWorkerThreadEventKind = 'started' | 'status' | 'delta' | 'chat-event' | 'output' | 'completed' | 'failed';
export type StreamWorkerThreadChatEvent = {
    type: 'runtime-state';
    payload: StreamReconnectingPayload;
} | {
    type: 'reasoning-delta';
    id: string;
    text: string;
} | {
    type: 'tool-start';
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
    categoryId?: ToolCategoryId;
} | {
    type: 'tool-progress';
    toolCallId: string;
    chunk: string;
    timestamp?: number;
} | {
    type: 'tool-metadata';
    toolCallId: string;
    title?: string;
    metadata?: Record<string, unknown>;
    timestamp?: number;
} | {
    type: 'tool-done';
    toolCallId: string;
    result: unknown;
    error?: string;
    effects?: StreamToolResultEffects;
    evidence?: ChatContextEvidenceRecord[];
    modelImage?: StreamToolResultModelImage;
} | {
    type: 'notice';
    kind: 'capability-auto-approval' | 'user-action-card' | 'workspace-auto-approval' | 'system-tool-install' | 'scheduled-task-proposal' | 'flagged-task';
    payload: unknown;
};
export interface StreamWorkerThreadPayload {
    kind: 'worker-thread';
    event: StreamWorkerThreadEventKind;
    threadId: string;
    /** 前端展示实例 id；同一个后端 threadId 被唤醒多次时，每次 activation 单独渲染。 */
    activationId?: LooseOptional<string>;
    taskId?: LooseOptional<string>;
    nodeId?: LooseOptional<string>;
    title: string;
    agentName?: LooseOptional<string>;
    roleId?: LooseOptional<AgentRoleId>;
    phase?: LooseOptional<TeamExecutionPhase>;
    status?: LooseOptional<ExecutionTaskStatus>;
    workspaceTarget?: LooseOptional<WorkspaceTaskTarget>;
    dag?: LooseOptional<PlanTaskDagContract>;
    timestamp: number;
    input?: LooseOptional<string>;
    text?: LooseOptional<string>;
    summary?: LooseOptional<string>;
    error?: LooseOptional<string>;
    chatEvent?: LooseOptional<StreamWorkerThreadChatEvent>;
    /** dispatch schema v2：worker thread 投影使用的 sub-agent 类型 id（自定义 agent 为其 slug id）。 */
    subagentType?: LooseOptional<string>;
    /** 文件式自定义 agent 的展示名；内置类型派发时为空，UI 用它替代 subagentType id 显示。 */
    customAgentName?: LooseOptional<string>;
    /** dispatch schema v2：sync 表示主链路需要较快收束，async 表示长尾后台任务。 */
    mode?: LooseOptional<'sync' | 'async'>;
    /** dispatch schema v2：已解析或覆写后的 model id。 */
    model?: LooseOptional<string>;
    /** dispatch schema v2：可用时写入结构化任务结果。 */
    result?: LooseOptional<SubAgentTaskResult>;
}
export type ToolExecutionPlanItemStatus = ExecutionTaskPlanStepStatus | 'in_progress';
export interface ToolExecutionPlanItem {
    id?: string;
    step: string;
    objective?: string;
    status: ToolExecutionPlanItemStatus;
    roleId?: AgentRoleId;
    kind?: ExecutionTaskPlanStep['kind'];
    mode?: ExecutionTaskPlanStep['mode'];
    dependsOn?: string[];
    required?: boolean;
}
export interface ToolExecutionPlanUpdate {
    explanation?: LooseOptional<string>;
    lifecycle?: 'active' | 'completed' | 'archived';
    plan: ToolExecutionPlanItem[];
}
export interface ToolConfirmationDecisionOptions {
    /** 需要用户亲自点击确认；不能被会话风险确认自动批准短路。 */
    requireManualApproval?: boolean;
    /** 本次确认的风险等级；未声明时按高风险处理。 */
    approvalRisk?: ToolApprovalRiskLevel;
    /** 本会话内可复用的稳定风险分类；相同 scope 用户批准一次后可自动放行。 */
    riskScope?: string;
    /** 是否在用户批准后记住 riskScope；默认记住，manual confirmation 不会被记住或复用。 */
    rememberRiskScope?: boolean;
    /** 使用一组通用用户动作卡片渲染本次确认。 */
    userActionCards?: UserActionCard[];
}
export interface ToolExecutionApi {
    executionId: string;
    awaitConfirmation: (message: string, abortSignal?: AbortSignal, options?: ToolConfirmationDecisionOptions) => Promise<void>;
    awaitConfirmationDecision: (message: string, abortSignal?: AbortSignal, options?: ToolConfirmationDecisionOptions) => Promise<{
        approved: boolean;
        message: Nullable<string>;
        autoApproved?: boolean;
    }>;
    awaitUserInput: (question: string, abortSignal?: AbortSignal) => Promise<string>;
    createTask: (input: {
        kind?: 'delegated';
        title: string;
        instruction: string;
        roleId: Nullable<AgentRoleId>;
        workflowType?: LooseOptional<WorkflowType>;
        expectedOutput?: LooseOptional<AgentRoleExpectedOutputKind>;
        delegatedByRoleId?: LooseOptional<AgentRoleId>;
        delegation?: LooseOptional<AgentDelegationContract>;
        linkedPlanStepId?: LooseOptional<string>;
        parentTaskId?: LooseOptional<string>;
    }) => ExecutionTaskRecord;
    startTask: (taskId: string) => void;
    completeTask: (taskId: string, result?: LooseOptional<string>) => void;
    failTask: (taskId: string, error: string) => void;
    getCurrentTaskId: () => string;
    getCurrentTask: () => ExecutionTaskRecord;
    getCurrentPlan: () => ExecutionTaskPlanStep[];
    updateCurrentPlan: (input: ToolExecutionPlanUpdate) => ExecutionTaskPlanStep[];
    getCurrentRecommendedAction: () => ExecutionTaskRecord['recommendedAction'];
    getCurrentExecutionAdvice: () => Nullable<ExecutionTaskExecutionAdvice>;
    validateDelegation: (targetRoleId: AgentRoleId, currentRoleId: Nullable<AgentRoleId>, fallbackAllowedRoles?: AgentRoleId[]) => {
        allowed: boolean;
        allowedNextRoles: AgentRoleId[];
        selectedPlanStepId: Nullable<string>;
        reason: Nullable<string>;
    };
}
export type BrowserActionPolicyDefault = 'allow' | 'deny';
export interface BrowserActionPolicyConfig {
    /** 没有命中 allow/deny/confirm 时的默认策略。 */
    default?: LooseOptional<BrowserActionPolicyDefault>;
    /** 允许的动作类别。非空时未列入动作默认拒绝，除非 default=allow。 */
    allow?: LooseOptional<string[]>;
    /** 拒绝的动作类别；优先级高于 confirm 和 allow。 */
    deny?: LooseOptional<string[]>;
    /** 需要用户确认的动作类别；优先级高于 allow。 */
    confirm?: LooseOptional<string[]>;
}
export interface AgentConfig {
    provider: ChatProviderId;
    model: string;
    apiKey: string;
    baseURL: string;
    locale?: AppLocale;
    sessionId?: string;
    tools?: string[];
    teamModelMatrix?: TeamModelMatrix;
    thinkingDepth?: ThinkingDepth;
    /** 本次请求的 Composer 思考力度 5 档；adapter 会据此决定 reasoning 开关/力度/预算。 */
    reasoningLevel?: ReasoningLevel;
    providerCapability?: ProviderCapabilityKind;
    autoMemoryEnabled?: boolean;
    sessionLineage?: LooseOptional<SessionLineageContext>;
    grantedPermissions?: ToolPermission[];
    promptFeatures?: ChatPromptFeatureId[];
    /** 实验能力：主 Agent 在独立 Git worktree 中执行并将变更写回工作区。 */
    workspaceSandboxEnabled?: boolean;
    goalMode?: boolean;
    space?: WorkspaceSpaceKind;
    browserActionPolicy?: LooseOptional<BrowserActionPolicyConfig>;
    toolSurfaceProfile?: ToolSurfaceProfileId;
    runProfile?: RunProfileSelectionId;
    permissionConfirmationMode?: PermissionConfirmationMode;
    /**
     * 无人值守执行（定时任务等）：不会创建等待 UI 应答的确认卡。显式低风险确认可按
     * permissionConfirmationMode 自动处理；高风险或要求人工确认的操作直接拒绝，避免后台挂起。
     */
    unattended?: boolean;
    windowId?: number;
    abortController?: AbortController;
    execution?: LooseOptional<ToolExecutionApi>;
    selectedSkillIds?: string[];
    /** 选中技能的调用参数（携带选择的那条用户消息文本）；技能正文 $ARGUMENTS 占位符按需替换。 */
    skillArguments?: string;
    agentSurfaceId?: LooseOptional<AgentSurfaceId>;
    developerContext?: LooseOptional<AgentDeveloperContext>;
}
export interface StreamToolResultEffects {
    /** 是否应触发工作区版本刷新（写文件/移动/删除等） */
    workspaceRefresh?: boolean;
    /** 是否产生了实际文件变更（非 dryRun 且非 unchanged） */
    fileChanged?: boolean;
    /** 是否应触发浏览器上下文刷新 */
    browserContextChanged?: boolean;
    /** 是否应触发工作区根目录变更 */
    workspaceMutated?: boolean;
    /**
     * 实际写入文件的工作区根目录绝对路径。
     * 当工具通过显式 cwd 写入非 activeRoot 工作区时，此字段携带真实写入路径，
     * 供 git 摘要刷新等逻辑按实际路径归属，而不是只看 activeRoot。
     */
    changedRoot?: string;
}
export interface StreamToolResultModelImage {
    data: string;
    mediaType: 'image/png' | 'image/jpeg';
}
export interface StreamAssistantGeneratedFilePayload {
    id: string;
    mediaType: string;
    data: string;
    size: number;
    filename?: string;
}
export interface StreamAssistantSourcePayload {
    id: string;
    sourceType: 'url';
    url: string;
    title?: string;
}
export type AgentEvent = {
    type: 'text-delta';
    text: string;
} | {
    type: 'reasoning-delta';
    id: string;
    text: string;
} | {
    type: 'assistant-generated-file';
    payload: StreamAssistantGeneratedFilePayload;
} | {
    type: 'assistant-source';
    payload: StreamAssistantSourcePayload;
} | {
    type: 'turn-context';
    payload: StreamTurnContextPayload;
} | {
    type: 'assistant-raw';
    payload: StreamAssistantRawPayload;
} | {
    type: 'worker-thread';
    payload: StreamWorkerThreadPayload;
} | {
    type: 'runtime';
    payload: ChatRuntimeEvent;
} | {
    type: 'tool-start';
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
    /** 工具所属类别，后端注入 */
    categoryId?: ToolCategoryId;
} | {
    type: 'tool-progress';
    toolCallId: string;
    chunk: string;
    timestamp?: number;
} | {
    type: 'tool-metadata';
    toolCallId: string;
    title?: string;
    metadata?: Record<string, unknown>;
    timestamp?: number;
} | {
    type: 'tool-done';
    toolCallId: string;
    result: unknown;
    error?: string;
    /** 工具副作用语义，后端计算后附加 */
    effects?: StreamToolResultEffects;
    /** 工具结果抽取出的上下文证据 */
    evidence?: ChatContextEvidenceRecord[];
    /** 工具提供给模型读取的图片数据，renderer 用它做聊天内预览。 */
    modelImage?: StreamToolResultModelImage;
} | {
    type: 'notice';
    /** notice 种类 */
    kind: 'capability-auto-approval' | 'user-action-card' | 'workspace-auto-approval' | 'system-tool-install' | 'scheduled-task-proposal' | 'flagged-task';
    /** notice 载荷，根据 kind 取不同类型 */
    payload: unknown;
};
//# sourceMappingURL=agent.d.ts.map

import type { AgentRoleId, ChatProviderId, WorkflowType } from './system';
import type { ToolCategoryId } from './tool';
import type { WorkspaceVerificationStatus } from './workspace';
export type ThinkingDepth = 'fast' | 'balanced' | 'deep';
/**
 * Composer 思考力度滑条的 5 档（与团队模型矩阵的 ThinkingDepth 解耦）：
 * off=不发 reasoning，low/medium/high=对应 reasoning_effort，ultra=最高力度并抬高 thinking budget。
 */
export type ReasoningLevel = 'off' | 'low' | 'medium' | 'high' | 'ultra';
export type TeamExecutionPhase = 'creating-task' | 'collecting-context' | 'preparing-tools' | 'building-prompt' | 'requesting-model' | 'preparing' | 'understanding' | 'planning' | 'researching' | 'executing' | 'executing-tool' | 'waiting-user-browser' | 'capturing-browser-screenshot' | 'verifying' | 'synthesizing' | 'waiting-confirmation' | 'completed';
export type TeamWorkerType = 'intake' | 'planner' | 'scout' | 'browser' | 'executor' | 'coder' | 'verifier' | 'synthesizer';
export type TeamModelProviderTarget = 'auto' | 'chat-config' | ChatProviderId;
export interface TeamWorkerModelConfig {
    provider: TeamModelProviderTarget;
    model: string;
    allowedModels: string[];
}
export type ThinkingDepthModelConfig = Record<TeamWorkerType, TeamWorkerModelConfig>;
export type TeamModelMatrix = Record<ThinkingDepth, ThinkingDepthModelConfig>;
export type TeamTaskKind = 'discover' | 'prepare' | 'mutate' | 'verify' | 'synthesize';
export type TeamRiskLevel = 'low' | 'medium' | 'high';
export type TeamExpectedArtifact = 'conversation' | 'task-result' | 'code-change' | 'plan';
export type WorkspaceTaskTargetKind = 'session' | 'project' | 'browser-site' | 'system';
export interface WorkspaceTaskTarget {
    kind: WorkspaceTaskTargetKind;
    rootPath?: LooseOptional<string>;
    browserUrl?: LooseOptional<string>;
    browserSessionId?: LooseOptional<string>;
}
export interface PlanTaskContract {
    inputs: string[];
    expectedOutputs: string[];
    dependencies: string[];
    artifactSchema: string;
    summaryPrompt: string;
}
export interface PlanTaskDagContract extends PlanTaskContract {
    nodeId: string;
    dependencySummaries: Array<{
        nodeId: string;
        summary: string;
    }>;
    latestSummary?: LooseOptional<string>;
}
export interface IntentEnvelope {
    workflowType: WorkflowType;
    riskLevel: TeamRiskLevel;
    needsWorkspace: boolean;
    needsBrowser: boolean;
    expectedArtifact: TeamExpectedArtifact;
    requiresApproval: boolean;
    confidence: number;
}
export interface PlanTaskNode {
    id: string;
    title: string;
    objective: string;
    kind: TeamTaskKind;
    workerType: TeamWorkerType;
    dependsOn: string[];
    allowedCapabilities: ToolCategoryId[];
    readScopes: string[];
    writeScope: Nullable<string>;
    workspaceTarget?: LooseOptional<WorkspaceTaskTarget>;
    repairWorkspaceTarget?: LooseOptional<WorkspaceTaskTarget>;
    artifactSchema: string;
    contract: PlanTaskContract;
    retryPolicy: {
        maxAttempts: number;
        replanOnFailure: boolean;
    };
    required: boolean;
}
export interface PlanGraphPatch {
    taskNodes: PlanTaskNode[];
    dependencies: Array<{
        from: string;
        to: string;
    }>;
    readScopes: string[];
    writeScope: Nullable<string>;
    successCriteria: string[];
    approvalPoints: string[];
    budgetClass: ThinkingDepth;
}
export interface WorkspaceWriteLease {
    scope: string;
    holderTaskId: string;
    acquiredAt: number;
}
export interface TaskResultArtifact {
    kind: string;
    label: string;
    value: string;
}
export interface StructuredTaskResult {
    summary: string;
    artifacts: TaskResultArtifact[];
    openIssues: string[];
    nextRecommendation: Nullable<string>;
    verificationStatus: WorkspaceVerificationStatus;
}
export interface TeamWorkerIsolationSummary {
    nodeId: string;
    sessionId: string;
    roleId: AgentRoleId;
    allowedToolCategories: ToolCategoryId[];
    allowedTools: string[];
    readScopes: string[];
    writeScope: Nullable<string>;
    workspaceTarget?: LooseOptional<WorkspaceTaskTarget>;
    modifiedPaths: string[];
    hasWorkspaceEdits: boolean;
    needsChangeInspection: boolean;
    needsVerificationCommand: boolean;
    verificationStatus: Nullable<WorkspaceVerificationStatus>;
    verificationFailure: LooseOptional<{
        command: string;
        status: Extract<WorkspaceVerificationStatus, 'failed' | 'timed-out'>;
        issues: string[];
    }>;
}
export interface ApprovalRequest {
    reason: string;
    riskType: string;
    preview: string;
    targetScope: string;
    rollbackHint: Nullable<string>;
}
export interface TeamModelSelectionTrace {
    category: TeamModelRouteCategory;
    provider: string;
    model: string;
    allowedModels?: string[];
    reason: string;
    timestamp: number;
}
export interface TeamSchedulerDecision {
    taskId: string;
    action: 'queued' | 'started' | 'completed' | 'failed' | 'blocked';
    reason: string;
    timestamp: number;
}
export type TeamModelRouteCategory = 'classifier' | 'planner' | 'scout' | 'browser' | 'writer' | 'verifier' | 'synthesizer';
//# sourceMappingURL=team.d.ts.map
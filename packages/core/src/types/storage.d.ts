import type { FlaggedTaskSuggestion } from './flaggedTask';
import type { ScheduledTaskProposal } from './scheduledTask';
export type JsonObject = Record<string, unknown>;
/**
 * 模型在对话中提议创建定时任务的可编辑确认卡区块。
 *
 * 由 `propose_scheduled_task` 工具结果经 notice 通道转成；渲染层用稳定表单控件
 * 渲染卡片，用户复核或修改后确认才真正创建任务。
 */
export interface ScheduledTaskProposalBlock {
    type: 'scheduled-task-proposal';
    proposal: ScheduledTaskProposal;
}
/**
 * Agent 顺手发现沉淀成的建议任务卡区块。
 *
 * 由 `flag_task` 工具结果经 notice 通道转成；用户「采纳」后由主进程派
 * 无头 agent 执行，状态经 IPC 推送在卡片上翻转。
 */
export interface FlaggedTaskSuggestionBlock {
    type: 'flagged-task';
    suggestion: FlaggedTaskSuggestion;
}
/** 当前会话可见历史的线性边界。 */
export interface SessionLineageContext {
    sessionId: string;
    activeBranchId?: LooseOptional<string>;
    visibleBranchIds?: string[];
    activeCheckpointId?: LooseOptional<string>;
    cutoffTimestamp?: LooseOptional<number>;
}
//# sourceMappingURL=storage.d.ts.map
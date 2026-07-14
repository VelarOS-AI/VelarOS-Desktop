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
/** 当前会话可见历史的线性边界。 */
export interface SessionLineageContext {
    sessionId: string;
    activeBranchId?: LooseOptional<string>;
    visibleBranchIds?: string[];
    activeCheckpointId?: LooseOptional<string>;
    cutoffTimestamp?: LooseOptional<number>;
}
//# sourceMappingURL=storage.d.ts.map
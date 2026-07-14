export interface ContextUsageEstimate {
    estimatedTokens: number;
    estimatedChars: number;
    contextWindow: number;
    /** 扣除输出预留与安全余量后的可用窗口；未启用预算调优时等于 contextWindow。 */
    usableContextWindow: number;
    /** 本次计量采用的输出预留 token 数（未启用时为 0）。 */
    reservedOutputTokens: number;
    tokenPercent: number;
    payloadPercent: number;
    percent: number;
}
export interface EstimateContextUsageOptions {
    contextWindow?: LooseOptional<number>;
    extraContext?: unknown;
    extraEstimatedTokens?: LooseOptional<number>;
    extraEstimatedChars?: LooseOptional<number>;
    /**
     * 为模型本轮输出预留的 token 数；提供后 tokenPercent 改对“可用窗口”计量。
     * 不提供时退化为旧行为（usable == contextWindow），保持向后兼容。
     */
    reservedOutputTokens?: LooseOptional<number>;
    /** 安全余量百分比，吸收本地估算与供应方计费口径偏差；与 reservedOutputTokens 同为可选。 */
    safetyMarginPercent?: LooseOptional<number>;
    /**
     * MMU 校准系数：由 ContextUsageCalibrator 依据“估算↔真实”残差学习得到，
     * 乘到 estimatedTokens 上以贴近供应方真实输入用量。缺省/非法时按 1 处理。
     */
    calibrationFactor?: LooseOptional<number>;
}
export declare const ContextUsageManualCompactionPercent = 50;
export declare const ContextUsageHighWatermarkPercent = 50;
export declare const ContextUsageSemanticPreSummaryPercent = 75;
export declare const ContextUsageCompactionPercent = 80;
export declare const ContextUsagePayloadCompactionChars = 400000;
/**
 * 治理窗口上限（tokens）：百分比水位一律按 min(模型窗口, 本上限) 计。
 * 超大窗口（如 1M）下，80% 水位≈78 万 tokens 实际不可达——压缩、语义预摘要、
 * 转交降级判定整套百分比治理会休眠，历史无界增长只剩注意力路由器兜底，
 * 成本与时延失去约束。按治理窗口计百分比后，大窗口模型的治理行为与 200K 窗口一致；
 * 小于上限的窗口不受影响（min 取模型窗口本身）。
 */
export declare const ContextUsageGovernedWindowTokens = 200000;
export declare function estimateContextUsage(model: string, systemPrompt: string, history: unknown, options?: EstimateContextUsageOptions): ContextUsageEstimate;
//# sourceMappingURL=contextUsage.d.ts.map
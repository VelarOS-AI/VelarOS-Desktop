/** 默认安全余量百分比：吸收本地估算与供应方计费口径的偏差。 */
export declare const DefaultContextSafetyMarginPercent = 4;
/** 输出预留占上下文窗口的比例。 */
export declare const DefaultOutputReserveRatio = 0.12;
/** 输出预留下限：再小的窗口也要给模型留出基本的成稿空间。 */
export declare const MinOutputReserveTokens = 1024;
/** 输出预留上限：超大窗口下不必无谓预留过多，留给输入侧更多额度。 */
export declare const MaxOutputReserveTokens = 32000;
/**
 * 缺页中断（context overflow）应急压缩的目标水位。
 * 比常规压缩目标更激进：真正撞墙时要一次性腾出足够空间，避免重试又立刻溢出。
 */
export declare const ContextOverflowRecoveryTargetPercent = 60;
export interface ContextWindowBudget {
    /** 模型上下文窗口原始大小（token）。 */
    contextWindow: number;
    /** 扣除输出预留与安全余量后，输入侧真正可用的额度（token）。 */
    usableContextWindow: number;
    /** 为模型本轮输出预留的 token 数。 */
    reservedOutputTokens: number;
    /** 实际采用的安全余量百分比。 */
    safetyMarginPercent: number;
}
export interface ResolveContextWindowBudgetInput {
    contextWindow: number;
    /** 显式输出预留；缺省时按窗口比例自动推导并夹在上下限之间。 */
    reservedOutputTokens?: LooseOptional<number>;
    /** 显式安全余量百分比；缺省采用默认值。 */
    safetyMarginPercent?: LooseOptional<number>;
}
/** 按窗口比例推导输出预留 token，并夹在上下限之间；显式值优先。 */
export declare function resolveReservedOutputTokens(contextWindow: number, requested?: LooseOptional<number>): number;
/** 由窗口、输出预留、安全余量计算输入侧可用额度（至少 1）。 */
export declare function resolveUsableContextWindow(input: {
    contextWindow: number;
    reservedOutputTokens: number;
    safetyMarginPercent: number;
}): number;
/** 解析完整的上下文窗口预算视图。 */
export declare function resolveContextWindowBudget(input: ResolveContextWindowBudgetInput): ContextWindowBudget;
//# sourceMappingURL=contextBudget.d.ts.map
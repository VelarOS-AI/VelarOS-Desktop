/** 上下文占用估算：产品流里 context-usage-estimate 事件的计量部分。 */
export interface ContextUsageEstimate {
  /** 本地仅估算文本；图片、音频、文档的供应方专用计量不在此口径内。 */
  mediaTokenCoverage?: 'none' | 'unknown'
  mediaPartCount?: number
  estimatedTokens: number
  estimatedChars: number
  contextWindow: number
  /** 扣除输出预留与安全余量后的可用窗口；未启用预算调优时等于 contextWindow。 */
  usableContextWindow: number
  /** 本次计量采用的输出预留 token 数（未启用时为 0）。 */
  reservedOutputTokens: number
  tokenPercent: number
  payloadPercent: number
  percent: number
}

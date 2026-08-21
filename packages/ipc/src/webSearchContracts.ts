/** 联网搜索密钥只暴露状态，不把明文从主进程回传 renderer。 */
export interface WebSearchCredentialStatus {
  readonly configured: boolean
  readonly encryptionAvailable: boolean
}

/** 空字符串表示清除；非空值只在主进程内加密后落盘。 */
export interface WebSearchSetApiKeyRequest {
  readonly apiKey: string
}

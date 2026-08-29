export interface ToolFeedbackPreparedPackage {
  readonly id: string
  readonly messagePreview: string
  readonly fileNames: readonly string[]
  readonly packageSizeBytes: number
  readonly redactionCount: number
  readonly excludedFileCount: number
  readonly expiresAt: string
}

export interface ToolFeedbackApi {
  prepare(message: string): Promise<ToolFeedbackPreparedPackage>
  submit(preparedPackageId: string): Promise<{ readonly id: string }>
  discard(preparedPackageId: string): void
}

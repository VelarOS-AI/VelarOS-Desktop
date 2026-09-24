export interface FeedbackEvidenceTextEntry {
  readonly path: string
  readonly content: string
}

export interface FeedbackEvidencePackageReport {
  readonly files: ReadonlyArray<{
    readonly path: string
    readonly sizeBytes: number
  }>
  readonly redactionCount: number
  readonly excludedFileCount: number
}

export interface SanitizedFeedbackEvidencePackage {
  readonly name: 'velaros-feedback-evidence.zip'
  readonly mediaType: 'application/zip'
  readonly bytes: Uint8Array
  readonly report: FeedbackEvidencePackageReport
}

export interface RedactionResult {
  readonly text: string
  readonly count: number
}

/** 人工确认前展示的本机证据摘要。 */
export interface PreparedFeedbackPackage {
  readonly id: string
  readonly messagePreview: string
  readonly fileNames: readonly string[]
  readonly packageSizeBytes: number
  readonly redactionCount: number
  readonly excludedFileCount: number
  readonly expiresAt: string
}

/** 由宿主提供的应用和运行环境信息。 */
export interface FeedbackEnvironment {
  readonly appVersion: string
  readonly platform: string
  readonly architecture: string
  readonly osType: string
  readonly osRelease: string
  readonly runtime: {
    readonly electron: Nullable<string>
    readonly chrome: Nullable<string>
    readonly node: string
  }
}

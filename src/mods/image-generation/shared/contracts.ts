export type GeneratedMediaKind = 'image' | 'video'

export interface GeneratedMediaResult {
  readonly ok: true
  readonly media: {
    readonly kind: GeneratedMediaKind
    readonly path: string
    readonly name: string
    readonly mediaType: string
    readonly size: number
    readonly provider: string
    readonly providerLabel: string
    readonly model: string
    readonly prompt: string
    readonly aspectRatio: string
    readonly durationSeconds?: number
  }
}

export interface ProviderBinaryResult {
  readonly bytes?: Uint8Array
  readonly url?: string
  readonly downloadHeaders?: Readonly<Record<string, string>>
  readonly mediaType: string
  readonly extension: string
  readonly model: string
}

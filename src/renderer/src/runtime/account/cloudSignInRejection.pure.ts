export interface CloudSignInRejectionPresentation {
  readonly duration: number
  readonly showClose: true
}

export function resolveCloudSignInRejectionPresentation(
  code: string
): Nullable<CloudSignInRejectionPresentation> {
  if (code !== 'DESKTOP_OFFLINE_SEAT_OCCUPIED') return null
  return {
    duration: Number.POSITIVE_INFINITY,
    showClose: true,
  }
}

import { AppError } from '@velaros/core/error'
import type { WebRemoteModelHostEvent, WebRemoteModelRequest } from '@velaros/model-runtime'

type ExternalAgentModelStreamOpener = (
  request: WebRemoteModelRequest,
  signal?: AbortSignal
) => Promise<ReadableStream<WebRemoteModelHostEvent>>

let activeOpener: Nullable<ExternalAgentModelStreamOpener> = null

export function bindExternalAgentModelStreamOpener(
  opener: ExternalAgentModelStreamOpener
): () => void {
  activeOpener = opener
  return () => {
    if (activeOpener === opener) activeOpener = null
  }
}

export function openExternalAgentModelStream(
  request: WebRemoteModelRequest,
  signal?: AbortSignal
): Promise<ReadableStream<WebRemoteModelHostEvent>> {
  if (!activeOpener) {
    throw new AppError('UNAVAILABLE', '网页模型桥尚未完成主进程绑定。')
  }
  return activeOpener(request, signal)
}

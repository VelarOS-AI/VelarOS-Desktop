import type { ChatAttachmentMeta } from '@velaros-ai/agent/protocol'
import { Result } from '@velaros-ai/core/result'

import { rendererIpc } from '@/ipc'

export interface RestoredLocalAttachmentFile {
  file: File
  path: string
  name: string
  mediaType: string
  lastModified: number
}

export async function readLocalAttachmentFile(
  sessionId: string,
  attachment: ChatAttachmentMeta
): Promise<Nullable<RestoredLocalAttachmentFile>> {
  const path = attachment.path?.trim()
  if (!path) return null

  const result = Result.unwrap(
    await rendererIpc.chat.readLocalAttachmentFile({
      sessionId,
      path,
      name: attachment.name,
      mediaType: attachment.mediaType,
      expectedSize: attachment.size,
      expectedLastModified: attachment.lastModified,
    })
  )

  const fileBuffer = new ArrayBuffer(result.data.byteLength)
  new Uint8Array(fileBuffer).set(result.data)

  const file = new File([fileBuffer], result.name, {
    type: result.mediaType,
    lastModified: Math.round(result.lastModified),
  })

  Object.defineProperty(file, 'path', {
    configurable: true,
    value: result.path,
  })

  return {
    file,
    path: result.path,
    name: result.name,
    mediaType: result.mediaType,
    lastModified: result.lastModified,
  }
}

import { useEffect, useState } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

const log = Log.tag('useSessionLocalImage')

interface SessionLocalImageOptions {
  sessionId: string
  /** 图片的绝对路径；null 时不读。 */
  path: Nullable<string>
  /** 已知的字节数，读的时候顺带核对；不知道给 0。 */
  bytes?: number
  /** false 时先不读（比如还没滚进视野）。 */
  enabled?: boolean
}

interface SessionLocalImage {
  url: Nullable<string>
  failed: boolean
}

/**
 * 会话能读到的一张本地图片，读成对象地址给 `<img>`：渲染进程没有 file:// 权限，字节走会话校验过的附件读取。
 * 换图或卸载时收回对象地址；读不出来 `failed` 为 true 并记一笔。
 */
export function useSessionLocalImage({
  sessionId,
  path,
  bytes = 0,
  enabled = true,
}: SessionLocalImageOptions): SessionLocalImage {
  const [image, setImage] = useState<SessionLocalImage>({ url: null, failed: false })

  useEffect(() => {
    setImage({ url: null, failed: false })
    if (!path || !enabled) return undefined
    let cancelled = false
    let objectUrl: Nullable<string> = null
    void (async () => {
      try {
        const file = Result.unwrap(
          await rendererIpc.chat.readLocalAttachmentFile({
            sessionId,
            path,
            expectedSize: bytes || undefined,
          })
        )
        if (cancelled) return
        const buffer = new ArrayBuffer(file.data.byteLength)
        new Uint8Array(buffer).set(file.data)
        objectUrl = URL.createObjectURL(new Blob([buffer], { type: file.mediaType || 'image/png' }))
        setImage({ url: objectUrl, failed: false })
      } catch (error) {
        log.warn('本地图片没读出来', { path, error: AppError.getMessage(error) })
        if (!cancelled) setImage({ url: null, failed: true })
      }
    })()
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [bytes, enabled, path, sessionId])

  return image
}

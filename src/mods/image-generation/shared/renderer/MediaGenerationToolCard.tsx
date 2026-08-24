import { type ReactElement, useEffect, useMemo, useState } from 'react'
import { ImageIcon, PlayIcon, SpinnerGapIcon, WarningCircleIcon } from '@phosphor-icons/react'
import type { ToolCallBlock } from '@velaros-ai/ui/conversation/contracts'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'

import { rendererIpc } from '@/ipc'

import type { GeneratedMediaResult } from '../contracts'

import styles from './MediaGenerationToolCard.module.css'

interface MediaGenerationToolCardProps {
  readonly block: ToolCallBlock
  readonly compact?: boolean
  readonly sessionId?: string
}

function asRecord(value: unknown): Nullable<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function readResult(value: unknown): Nullable<GeneratedMediaResult> {
  const root = asRecord(value)
  const media = asRecord(root?.media)
  if (
    root?.ok !== true ||
    (media?.kind !== 'image' && media?.kind !== 'video') ||
    !readString(media.path) ||
    !readString(media.mediaType)
  )
    return null
  return value as GeneratedMediaResult
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

function RunningCard({ block }: { readonly block: ToolCallBlock }): ReactElement {
  const metadata = asRecord(block.metadata)
  const kind = metadata?.mediaKind === 'video' ? 'video' : 'image'
  const prompt = readString(metadata?.prompt) || readString(block.args.prompt)
  const detail = readString(metadata?.detail) || block.progress ||
    (kind === 'video' ? '正在生成视频' : '正在生成图片')
  return (
    <div className={styles.card} data-state="running" data-kind={kind}>
      <div className={styles.placeholder}>
        <div className={styles.glow} />
        <SpinnerGapIcon className={styles.spinner} size={28} weight="bold" />
        <div className={styles.runningText}>
          <strong>{kind === 'video' ? '视频生成中' : '图片生成中'}</strong>
          <span>{detail}</span>
        </div>
      </div>
      {prompt && <p className={styles.prompt}>{prompt}</p>}
    </div>
  )
}

export function MediaGenerationToolCard({
  block,
  compact,
  sessionId,
}: MediaGenerationToolCardProps): ReactElement {
  const result = readResult(block.result)
  const [imageUrl, setImageUrl] = useState('')
  const [localError, setLocalError] = useState('')
  const media = result?.media
  const isImage = media?.kind === 'image'

  useEffect(() => {
    if (!isImage || !media || !sessionId) return
    let active = true
    let objectUrl = ''
    void rendererIpc.chat
      .readLocalAttachmentFile({
        sessionId,
        path: media.path,
        name: media.name,
        mediaType: media.mediaType,
        expectedSize: media.size,
      })
      .then((loaded) => {
        if (!active) return
        if (!loaded.ok) {
          setLocalError(loaded.error.message)
          return
        }
        const buffer = new ArrayBuffer(loaded.data.data.byteLength)
        new Uint8Array(buffer).set(loaded.data.data)
        objectUrl = URL.createObjectURL(new Blob([buffer], { type: loaded.data.mediaType }))
        setImageUrl(objectUrl)
      })
      .catch((error: unknown) => {
        if (active) setLocalError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [isImage, media, sessionId])

  const ratioStyle = useMemo(() => {
    const ratio = media?.aspectRatio ?? '16:9'
    const [width, height] = ratio.split(':').map(Number)
    return { aspectRatio: width > 0 && height > 0 ? `${width} / ${height}` : '16 / 9' }
  }, [media?.aspectRatio])

  if (block.isRunning) return <RunningCard block={block} />

  if (block.error || !result || !media)
    return (
      <div className={styles.card} data-state="error">
        <div className={styles.errorHeader}>
          <WarningCircleIcon size={20} weight="fill" />
          <strong>生成失败</strong>
        </div>
        <p>{block.error || '生成服务没有返回可展示的媒体。'}</p>
      </div>
    )

  const playVideo = async (): Promise<void> => {
    if (!sessionId) {
      setLocalError('当前会话不可用，无法打开系统播放器。')
      return
    }
    const opened = await rendererIpc.system.openPath(sessionId, media.path)
    if (!opened.ok) setLocalError(opened.error.message)
  }

  return (
    <div className={styles.card} data-state="success" data-kind={media.kind} data-compact={compact}>
      {media.kind === 'image' ? (
        <div className={styles.mediaFrame} style={ratioStyle}>
          {imageUrl ? (
            <img className={styles.image} src={imageUrl} alt={media.prompt} />
          ) : (
            <div className={styles.imageFallback}>
              <ImageIcon size={28} />
              <span>{localError || '正在载入图片…'}</span>
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          className={styles.videoCover}
          style={ratioStyle}
          onClick={() => void playVideo()}
          aria-label="使用系统播放器播放生成的视频"
        >
          <div className={styles.videoGradient} />
          <div className={styles.playButton}>
            <PlayIcon size={26} weight="fill" />
          </div>
          <span className={styles.videoLabel}>已生成 · 点击使用系统播放器播放</span>
        </button>
      )}
      <div className={styles.details}>
        <div className={styles.heading}>
          <strong>{media.kind === 'image' ? '图片已生成' : '视频已生成'}</strong>
          <span>
            {media.providerLabel} · {media.aspectRatio}
            {media.durationSeconds ? ` · ${media.durationSeconds}s` : ''} · {formatBytes(media.size)}
          </span>
        </div>
        <p className={styles.prompt}>{media.prompt}</p>
        {media.kind === 'video' && (
          <Button size="sm" variant="secondary" onClick={() => void playVideo()}>
            <PlayIcon size={14} weight="fill" />
            系统播放器播放
          </Button>
        )}
        {localError && <p className={styles.localError}>{localError}</p>}
      </div>
    </div>
  )
}

import { memo, type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react'
import { readStringScalar } from '@utils'

import { isArray, isBoolean, isEmpty, isFalse, isFiniteNumber, isNumber, isPresent,isRecord, isTrue, Log, optionalWhenLazy } from '@velaros/core'
import { Result } from '@velaros/core/result'
import type { ContentBlock, ToolCallBlock as ToolCallBlockType } from '@velaros/core/types'
import { ImagePreviewDialog } from '@velaros/ui/primitives/overlays/ImagePreviewDialog'

import { useChatToolRenderCapabilities } from '@hooks/chat/toolRender/chatToolRenderCapabilitiesContext'
import { useDisclosurePresence } from '@hooks/ui/useDisclosurePresence'
import { useImagePreviewDialogMessages } from '@hooks/ui/useImagePreviewDialogMessages'
import { AutoScrollSuspendEventName } from '@utils/dom/scrollBehavior.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)
const log = Log.tag('browser-screenshot-group')

interface BrowserScreenshot {
  id: string
  path: string
  relativePath: string
  width: number
  height: number
  bytes: number
  capturedAt: number
  metadata: Nullable<Record<string, unknown>>
  diff: Nullable<Record<string, unknown>>
  loginGate: Nullable<Record<string, unknown>>
  modelImage: Nullable<Record<string, unknown>>
}

export type BrowserScreenshotDisplayMode = 'original' | 'model-debug'

interface BrowserScreenshotDisplayImage {
  id: string
  path: string
  relativePath: string
  mediaType: 'image/jpeg' | 'image/png'
  width: number
  height: number
  bytes: number
}

function readString(value: unknown): Nullable<string> {
  return readStringScalar(value)
}

function readNumber(value: unknown): Nullable<number> {
  return isFiniteNumber(value) ? value : null
}

function readBoolean(value: unknown): Nullable<boolean> {
  return isBoolean(value) ? value : null
}

function toLocalImageUrl(path: string): string {
  const normalizedPath = path.replace(/\\/g, '/')
  const withLeadingSlash = /^[a-zA-Z]:\//.test(normalizedPath)
    ? `/${normalizedPath}`
    : normalizedPath

  return `file://${withLeadingSlash
    .split('/')
    .map((part, index) => (index === 0 ? part : encodeURIComponent(part)))
    .join('/')}`
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`
  return `${Math.round(bytes / 1024 / 102.4) / 10} MB`
}

function getRecentEventCount(metadata: Nullable<Record<string, unknown>>): number {
  const events = metadata?.recentEvents
  return isArray(events) ? events.length : 0
}

function getStabilityLabel(metadata: Nullable<Record<string, unknown>>): string {
  const stability = isRecord(metadata?.stability) ? metadata.stability : null
  const reason = readString(stability?.reason)
  switch (reason) {
    case 'stable':
      return '页面稳定'
    case 'timeout':
      return '稳定超时'
    default:
      return ''
  }
}

function getDiffLabel(diff: Nullable<Record<string, unknown>>): string {
  const reason = readString(diff?.reason)
  const changedRatio = readNumber(diff?.changedRatio)
  const suffix = isNumber(changedRatio) ? ` ${Math.round(changedRatio * 1000) / 10}%` : ''
  switch (reason) {
    case 'first-capture':
      return '首次截图'
    case 'unchanged':
      return '无变化'
    case 'changed':
      return `已变化${suffix}`
    default:
      return '已截图'
  }
}

function getLoginLabel(
  metadata: Nullable<Record<string, unknown>>,
  loginGate: Nullable<Record<string, unknown>>
): string {
  const prompted = !!readBoolean(loginGate?.prompted)
  if (prompted) return readBoolean(loginGate?.approved) ? '登录后继续' : '登录待处理'

  const login = isRecord(metadata?.login) ? metadata.login : null
  if (!isTrue(login?.requiresLogin)) return ''

  const confidence = readNumber(login?.confidence)
  return isNumber(confidence) ? `需登录 ${Math.round(confidence * 100)}%` : '需登录'
}

function getScreenshotMetaLine(screenshot: BrowserScreenshot): string {
  const sizeLabel =
    screenshot.width > 0 && screenshot.height > 0 ? `${screenshot.width}×${screenshot.height}` : ''
  const modelImageBytes = readNumber(screenshot.modelImage?.bytes)

  return [
    sizeLabel,
    formatBytes(screenshot.bytes),
    getStabilityLabel(screenshot.metadata),
    getDiffLabel(screenshot.diff),
    getLoginLabel(screenshot.metadata, screenshot.loginGate),
    getRecentEventCount(screenshot.metadata) > 0
      ? `事件 ${getRecentEventCount(screenshot.metadata)}`
      : '',
    modelImageBytes ? `模型图 ${formatBytes(modelImageBytes)}` : '',
  ]
    .filter((value) => !!value)
    .join(' · ')
}

function getScreenshotDisplayImage(
  screenshot: BrowserScreenshot,
  displayMode: BrowserScreenshotDisplayMode
): BrowserScreenshotDisplayImage {
  const modelPath = readString(screenshot.modelImage?.path)
  const modelMediaType = screenshot.modelImage?.mediaType
  if (displayMode === 'model-debug' && modelPath) return {
      id: `${screenshot.id}:model:${modelPath}`,
      path: modelPath,
      relativePath: readString(screenshot.modelImage?.relativePath) ?? screenshot.relativePath,
      mediaType:
        modelMediaType === 'image/jpeg' || modelMediaType === 'image/png'
          ? modelMediaType
          : 'image/png',
      width: readNumber(screenshot.modelImage?.width) ?? screenshot.width,
      height: readNumber(screenshot.modelImage?.height) ?? screenshot.height,
      bytes: readNumber(screenshot.modelImage?.bytes) ?? 0,
    }

  return {
    id: `${screenshot.id}:original:${screenshot.path}`,
    path: screenshot.path,
    relativePath: screenshot.relativePath,
    mediaType: 'image/png',
    width: screenshot.width,
    height: screenshot.height,
    bytes: screenshot.bytes,
  }
}

function readBrowserScreenshotArtifact(
  block: ToolCallBlockType,
  artifact: unknown,
  options: { source: string; skipUnchanged: boolean }
): Nullable<BrowserScreenshot> {
  if (!isRecord(artifact)) return null

  if (isFalse(artifact.ok)) return null

  const diff = isRecord(artifact.diff) ? artifact.diff : null
  if (
    options.skipUnchanged &&
    (isFalse(diff?.changed) || readString(diff?.reason) === 'unchanged')
  ) return null

  const path = readString(artifact.path)
  if (!path) return null

  const capturedAt = readNumber(artifact.capturedAt) ?? 0
  return {
    id: `${options.source}:${block.toolCallId}:${path}:${capturedAt}`,
    path,
    relativePath: readString(artifact.relativePath) ?? path,
    width: readNumber(artifact.width) ?? 0,
    height: readNumber(artifact.height) ?? 0,
    bytes: readNumber(artifact.bytes) ?? 0,
    capturedAt,
    metadata: isRecord(artifact.metadata) ? artifact.metadata : null,
    diff,
    loginGate: isRecord(artifact.loginGate) ? artifact.loginGate : null,
    modelImage: isRecord(artifact.modelImage) ? artifact.modelImage : null,
  }
}

function readBrowserScreenshot(block: ToolCallBlockType): Nullable<BrowserScreenshot> {
  if (!isRecord(block.result)) return null

  if (isRecord(block.result.automaticScreenshot)) return readBrowserScreenshotArtifact(block, block.result.automaticScreenshot, {
      source: 'automatic',
      skipUnchanged: true,
    })

  if (block.toolName !== 'browser_capture_screenshot') return null

  return readBrowserScreenshotArtifact(block, block.result, {
    source: 'manual',
    skipUnchanged: false,
  })
}

function collectBrowserScreenshots(blocks: ContentBlock[]): BrowserScreenshot[] {
  const screenshots: BrowserScreenshot[] = []

  for (const block of blocks) {
    if (block.type !== 'tool-call') continue
    const screenshot = readBrowserScreenshot(block)
    if (screenshot) screenshots.push(screenshot)
  }

  return screenshots
}

export function hasVisibleBrowserScreenshots(blocks: ContentBlock[]): boolean {
  for (const block of blocks) {
    if (block.type !== 'tool-call') continue
    if (readBrowserScreenshot(block)) return true
  }

  return false
}

interface BrowserScreenshotCardProps {
  displayImage: BrowserScreenshotDisplayImage
  index: number
  screenshot: BrowserScreenshot
  src: string
  onOpen: (index: number) => void
}

function BrowserScreenshotCard({
  displayImage,
  index,
  screenshot,
  src,
  onOpen,
}: BrowserScreenshotCardProps): ReactElement {
  const { t } = useI18n()
  const aspectRatio =
    optionalWhenLazy((displayImage.width > 0 && displayImage.height > 0), () => `${displayImage.width} / ${displayImage.height}`)
  const metaLine = getScreenshotMetaLine(screenshot)

  return (
    <button
      type="button"
      className={styles.browserScreenshotCard}
      style={{ aspectRatio }}
      aria-label={t('chat.openImagePreview')}
      title={t('chat.openImagePreview')}
      onClick={() => onOpen(index)}
    >
      <img
        className={styles.browserScreenshotImage}
        src={src}
        alt={t('browser.screenshotGroup')}
        draggable={false}
      />
      <span className={styles.browserScreenshotMeta}>
        <span className={styles.browserScreenshotName}>{displayImage.relativePath}</span>
        {!!metaLine && <span className={styles.browserScreenshotStats}>{metaLine}</span>}
      </span>
    </button>
  )
}

export const BrowserScreenshotGroup = memo(function BrowserScreenshotGroup({
  blocks,
  displayMode = 'original',
  sessionId,
}: {
  blocks: ContentBlock[]
  displayMode?: BrowserScreenshotDisplayMode
  sessionId: string
}): Nullable<ReactElement> {
  const { t } = useI18n()
  const capabilities = useChatToolRenderCapabilities()
  const imagePreviewMessages = useImagePreviewDialogMessages()
  const [expanded, setExpanded] = useState(false)
  const [previewOpenIndex, setPreviewOpenIndex] = useState<Nullable<number>>(null)
  const [objectUrlsById, setObjectUrlsById] = useState<ReadonlyMap<string, string>>(() => new Map())
  const { mounted: isMounted, visible: isVisible } = useDisclosurePresence(expanded)
  const screenshots = useMemo(() => collectBrowserScreenshots(blocks), [blocks])
  const displayItems = useMemo(
    () =>
      screenshots.map((screenshot) => ({
        displayImage: getScreenshotDisplayImage(screenshot, displayMode),
        screenshot,
      })),
    [displayMode, screenshots]
  )
  const displayItemsRef = useRef(displayItems)
  const screenshotSignature = useMemo(
    () => {
      let signature = ''

      for (const { displayImage } of displayItems) {
        const itemSignature = [
          displayImage.id,
          displayImage.mediaType,
          displayImage.bytes,
          displayImage.relativePath,
        ].join(':')
        signature = signature ? `${signature}|${itemSignature}` : itemSignature
      }

      return signature
    },
    [displayItems]
  )
  displayItemsRef.current = displayItems

  useEffect(() => {
    const currentDisplayItems = displayItemsRef.current

    if (isEmpty(currentDisplayItems)) {
      setObjectUrlsById(new Map())
      return undefined
    }

    const readLocalAttachmentFile = capabilities.readLocalAttachmentFile

    if (!readLocalAttachmentFile) {
      setObjectUrlsById(
        new Map(
          currentDisplayItems.map(({ displayImage }) => [
            displayImage.id,
            toLocalImageUrl(displayImage.path),
          ])
        )
      )
      return undefined
    }

    let cancelled = false
    const createdObjectUrls: string[] = []

    void (async () => {
      const entries = await Promise.all(
        currentDisplayItems.map(async ({ displayImage }): Promise<readonly [string, string]> => {
          try {
            const result = Result.unwrap(
              await readLocalAttachmentFile({
                sessionId,
                path: displayImage.path,
                name: displayImage.relativePath.split('/').at(-1) ?? 'browser-screenshot.png',
                mediaType: displayImage.mediaType,
                expectedSize: displayImage.bytes || undefined,
              })
            )
            const buffer = new ArrayBuffer(result.data.byteLength)
            new Uint8Array(buffer).set(result.data)
            const objectUrl = URL.createObjectURL(
              new Blob([buffer], { type: result.mediaType || 'image/png' })
            )
            createdObjectUrls.push(objectUrl)
            return [displayImage.id, objectUrl]
          } catch (error) {
            log.debug('读取浏览器截图模型图失败，回退到原图路径', { error: String(error) })
            return [displayImage.id, toLocalImageUrl(displayImage.path)]
          }
        })
      )

      if (cancelled) {
        createdObjectUrls.forEach((objectUrl) => URL.revokeObjectURL(objectUrl))
        return
      }

      setObjectUrlsById(new Map(entries))
    })()

    return () => {
      cancelled = true
      createdObjectUrls.forEach((objectUrl) => URL.revokeObjectURL(objectUrl))
    }
  }, [capabilities.readLocalAttachmentFile, screenshotSignature, sessionId])

  const previewItems = useMemo(
    () =>
      displayItems.map(({ displayImage, screenshot }) => ({
        id: displayImage.id,
        src: objectUrlsById.get(displayImage.id) ?? toLocalImageUrl(displayImage.path),
        alt: t('browser.screenshotGroup'),
        title: displayImage.relativePath,
        description: getScreenshotMetaLine(screenshot),
      })),
    [displayItems, objectUrlsById, t]
  )

  useEffect(() => {
    if (!isPresent(previewOpenIndex)) return

    if (previewOpenIndex >= previewItems.length) {
      setPreviewOpenIndex(previewItems.length ? previewItems.length - 1 : null)
    }
  }, [previewItems.length, previewOpenIndex])

  if (isEmpty(screenshots)) return null

  const label = `${t('browser.screenshotGroup')} · ${t('browser.screenshotGroupCount', {
    count: screenshots.length,
  })}`

  return (
    <section
      className={cx('toolActivityDisclosure', 'browserScreenshotGroup')}
      aria-label={t('browser.screenshotGroup')}
    >
      <button
        type="button"
        className={styles.toolActivityToggle}
        aria-expanded={expanded}
        title={label}
        onClick={(event) => {
          event.currentTarget.dispatchEvent(
            new Event(AutoScrollSuspendEventName, { bubbles: true })
          )
          setExpanded((value) => !value)
        }}
      >
        <span className={styles.toolActivityLabel}>{label}</span>
        {(displayMode === 'model-debug') && (
          <span className={styles.browserScreenshotDevBadge}>DEV</span>
        )}
        <CaretRightIcon
          size={14}
          weight="bold"
          className={cx('toolActivityChevron', expanded && 'toolActivityChevronExpanded')}
          aria-hidden="true"
        />
      </button>
      {isMounted && (
        <div
          className={cx(
            'toolActivityBodyShell',
            expanded && isVisible && 'toolActivityBodyShellExpanded'
          )}
          aria-hidden={!isVisible}
        >
          <div className={styles.toolActivityBodyFrame}>
            <div className={styles.toolActivityBody}>
              <div className={styles.browserScreenshotGrid}>
                {displayItems.map(({ displayImage, screenshot }, index) => (
                  <BrowserScreenshotCard
                    key={screenshot.id}
                    displayImage={displayImage}
                    index={index}
                    screenshot={screenshot}
                    src={previewItems[index]?.src ?? toLocalImageUrl(displayImage.path)}
                    onOpen={setPreviewOpenIndex}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      <ImagePreviewDialog
        items={previewItems}
        openIndex={previewOpenIndex}
        onOpenIndexChange={setPreviewOpenIndex}
        messages={imagePreviewMessages}
      />
    </section>
  )
})

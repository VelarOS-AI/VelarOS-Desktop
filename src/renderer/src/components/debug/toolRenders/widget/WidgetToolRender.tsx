import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowsClockwiseIcon,
  CaretDownIcon,
  CaretRightIcon,
  CodeIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { Prism as SyntaxHighlighter, type SyntaxHighlighterProps } from 'react-syntax-highlighter'
import { oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism'
import type { AppLocale, ToolCallBlock } from '@shared/types'
import { CopyButton, IconButton } from '@/components/ui'
import { useIntersectionObserver } from '@/hooks/ui/useIntersectionObserver'
import { useI18n } from '@/i18n'
import { ToolRenderRegistry } from '@/utils/ToolRenderRegistry'
import styles from '@/styles/WidgetToolRender.module.css'

const WidgetIframeSandbox = 'allow-scripts allow-same-origin'
const DefaultWidgetHeight = 400
const MinWidgetHeight = 120
const MaxWidgetHeight = 900
const WidgetCodeTheme: NonNullable<SyntaxHighlighterProps['style']> = {
  ...oneLight,
  'pre[class*="language-"]': {
    ...oneLight['pre[class*="language-"]'],
    margin: 0,
    padding: 0,
    background: 'transparent',
    color: '#111827',
    textShadow: 'none',
  },
  'code[class*="language-"]': {
    ...oneLight['code[class*="language-"]'],
    background: 'transparent',
    color: '#111827',
    textShadow: 'none',
    fontFamily: 'inherit',
  },
}

const WidgetDesignCss = `
:root {
  --p: #262626;
  --s: #666a70;
  --t: #8b9097;
  --bg2: #f7f7f8;
  --bg3: rgba(17, 17, 17, 0.045);
  --b: rgba(15, 15, 15, 0.09);
  --color-text-primary: #262626;
  --color-text-secondary: #666a70;
  --color-text-tertiary: #8b9097;
  --color-text-info: #2563eb;
  --color-text-danger: #dc2626;
  --color-text-success: #15803d;
  --color-text-warning: #d97706;
  --color-background-primary: #ffffff;
  --color-background-secondary: #f7f7f8;
  --color-background-tertiary: rgba(17, 17, 17, 0.045);
  --color-background-info: rgba(37, 99, 235, 0.085);
  --color-background-danger: rgba(220, 38, 38, 0.08);
  --color-background-success: rgba(21, 128, 61, 0.08);
  --color-background-warning: rgba(217, 119, 6, 0.08);
  --color-border-primary: rgba(15, 15, 15, 0.12);
  --color-border-secondary: rgba(15, 15, 15, 0.09);
  --color-border-tertiary: rgba(15, 15, 15, 0.07);
  --font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", sans-serif;
  --font-serif: Georgia, serif;
  --font-mono: ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Monaco, Consolas, monospace;
  --border-radius-md: 8px;
  --border-radius-lg: 10px;
  --border-radius-xl: 12px;
}
* { box-sizing: border-box; }
html { min-height: 100%; background: transparent; color: var(--color-text-primary); font-family: var(--font-sans); }
body { width: 100%; min-height: 100%; margin: 0; overflow-x: hidden; background: transparent; color: var(--color-text-primary); font-family: var(--font-sans); }
body > * { max-width: 100%; }
svg text { fill: var(--p); font-family: var(--font-sans); }
svg rect, svg circle, svg ellipse { fill: var(--bg2); stroke: var(--b); }
svg .t { font-size: 14px; fill: var(--p); }
svg .ts { font-size: 12px; fill: var(--s); }
svg .th { font-size: 14px; font-weight: 500; fill: var(--p); }
svg .box { fill: var(--bg2); stroke: var(--b); }
svg .node { cursor: pointer; }
svg .node:hover { opacity: .82; }
svg .arr { stroke: var(--t); stroke-width: 1.5; fill: none; }
svg .leader { stroke: var(--t); stroke-width: .5; stroke-dasharray: 4 3; fill: none; }
svg line, svg path, svg polyline { fill: none; }
svg .c-purple > rect, svg .c-purple > circle, svg .c-purple > ellipse { fill: #f2f0fb; stroke: #7b73c7; }
svg .c-purple > .th, svg .c-purple > .t { fill: #34305f; }
svg .c-purple > .ts { fill: #6f68b4; }
svg .c-teal > rect, svg .c-teal > circle, svg .c-teal > ellipse { fill: #eaf6f2; stroke: #34816e; }
svg .c-teal > .th, svg .c-teal > .t { fill: #143f37; }
svg .c-teal > .ts { fill: #317866; }
svg .c-coral > rect, svg .c-coral > circle { fill: #fbf0ec; stroke: #b26a51; }
svg .c-coral > .th, svg .c-coral > .t { fill: #583025; }
svg .c-coral > .ts { fill: #9e604a; }
svg .c-blue > rect, svg .c-blue > circle { fill: #eef5fb; stroke: #4f82b6; }
svg .c-blue > .th, svg .c-blue > .t { fill: #1b3d5d; }
svg .c-blue > .ts { fill: #4979aa; }
svg .c-green > rect, svg .c-green > circle { fill: #eef5e8; stroke: #648845; }
svg .c-green > .th, svg .c-green > .t { fill: #314321; }
svg .c-green > .ts { fill: #5b7d3f; }
svg .c-amber > rect, svg .c-amber > circle { fill: #fbf1df; stroke: #a47732; }
svg .c-amber > .th, svg .c-amber > .t { fill: #4d3719; }
svg .c-amber > .ts { fill: #946b2e; }
svg .c-gray > rect, svg .c-gray > circle { fill: #f3f3f2; stroke: #73716e; }
svg .c-gray > .th, svg .c-gray > .t { fill: #343331; }
svg .c-gray > .ts { fill: #6d6b68; }
svg .c-pink > rect, svg .c-pink > circle { fill: #faeef3; stroke: #b45f7d; }
svg .c-pink > .th, svg .c-pink > .t { fill: #5a2d3c; }
svg .c-pink > .ts { fill: #a95874; }
svg .c-red > rect, svg .c-red > circle { fill: #fbeeee; stroke: #bd5c5c; }
svg .c-red > .th, svg .c-red > .t { fill: #5c2929; }
svg .c-red > .ts { fill: #aa5555; }
button { background: rgba(255, 255, 255, 0.72); border: 1px solid var(--color-border-secondary); border-radius: var(--border-radius-md); color: var(--color-text-primary); padding: 6px 14px; font-size: 14px; cursor: pointer; font-family: var(--font-sans); box-shadow: inset 0 1px 0 rgba(255,255,255,.62); }
button:hover { background: var(--bg3); border-color: var(--color-border-primary); }
button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible { outline: 2px solid rgba(37, 99, 235, 0.24); outline-offset: 2px; }
input[type="range"] { -webkit-appearance: none; height: 4px; background: rgba(15, 15, 15, 0.12); border-radius: 999px; outline: none; }
input[type="range"]::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 16px; border: 1px solid rgba(15,15,15,.12); border-radius: 50%; background: #ffffff; box-shadow: 0 1px 4px rgba(15,15,15,.12); cursor: pointer; }
input[type="text"], input[type="number"], textarea, select { height: 36px; background: rgba(255,255,255,.82); border: 1px solid var(--color-border-tertiary); border-radius: var(--border-radius-md); color: var(--color-text-primary); padding: 0 10px; font-size: 14px; font-family: var(--font-sans); outline: none; }
`

const WidgetSvgFitCss = `
body > svg:first-child {
  display: block;
  width: 100% !important;
  max-width: 100%;
  height: auto !important;
}
`

function clampHeight(value: number): number {
  return Math.min(Math.max(Math.ceil(value), MinWidgetHeight), MaxWidgetHeight)
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && !value.trim().isBlank ? value.trim() : null
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function formatWidgetIdentifier(value: unknown): string | null {
  return readString(value)?.replaceAll('_', ' ').trim() ?? null
}

function readLocalizedWidgetTitle(args: Record<string, unknown>, locale: AppLocale): string | null {
  const titleMap =
    readRecord(args.display_title) ??
    readRecord(args.localized_title) ??
    readRecord(args.title_i18n)

  if (!titleMap) {
    return null
  }

  const localeKeys = locale === 'zh-CN' ? ['zh-CN', 'zh', 'zhCN'] : ['en-US', 'en', 'enUS']
  for (const key of localeKeys) {
    const title = readString(titleMap[key])
    if (title) {
      return title
    }
  }

  return null
}

function resolveWidgetTitle(
  args: Record<string, unknown>,
  locale: AppLocale,
  fallback: string
): string {
  const localizedTitle = readLocalizedWidgetTitle(args, locale)
  if (localizedTitle) {
    return localizedTitle
  }

  const identifierTitle = formatWidgetIdentifier(args.title)
  if (!identifierTitle) {
    return fallback
  }

  if (locale === 'zh-CN' && /^[\x00-\x7f\s]+$/.test(identifierTitle)) {
    return fallback
  }

  return identifierTitle
}

function getWidgetCodeLanguage(widgetCode: string): string {
  const trimmedCode = widgetCode.trimStart()
  return /^<svg[\s>]/i.test(trimmedCode) ? 'svg' : 'html'
}

function buildWidgetHtml(widgetCode: string): string {
  const isSvg = widgetCode.trimStart().startsWith('<svg')
  const bodyStyle = isSvg
    ? 'margin:0;width:100%;min-height:100%;background:transparent;color:var(--color-text-primary);'
    : 'margin:0;padding:16px;font-family:var(--font-sans);background:transparent;color:var(--color-text-primary);'

  const head =
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<style>' +
    WidgetDesignCss +
    (isSvg ? WidgetSvgFitCss : '') +
    'body{' +
    bodyStyle +
    '}' +
    '</style>' +
    '<script>' +
    "window.sendPrompt=function(text){window.parent.postMessage({type:'velaros-widget-send-prompt',prompt:String(text||'')},'*')};" +
    "window.openLink=function(url){window.parent.postMessage({type:'velaros-widget-open-link',url:String(url||'')},'*')};" +
    "window.widgetBridge={send:function(payload){window.parent.postMessage({type:'velaros-widget-message',payload:payload},'*')}};" +
    "window.addEventListener('error',function(event){window.parent.postMessage({type:'velaros-widget-error',message:String(event.message||'Widget error')},'*')});" +
    '</script></head><body>'

  const tail =
    '<script>' +
    '(function(){' +
    'function reportHeight(){' +
    'var h=Math.max(document.body.scrollHeight,document.documentElement.scrollHeight,document.body.offsetHeight,document.documentElement.offsetHeight);' +
    "window.parent.postMessage({type:'velaros-widget-resize',height:h},'*');" +
    '}' +
    'if(window.ResizeObserver){new ResizeObserver(reportHeight).observe(document.body);}' +
    "window.addEventListener('resize',reportHeight);" +
    "window.addEventListener('load',function(){setTimeout(reportHeight,120);setTimeout(reportHeight,420);});" +
    'setTimeout(reportHeight,40);' +
    '})();' +
    '</script></body></html>'

  return head + widgetCode + tail
}

interface WidgetFrameProps {
  html: string
  initialHeight: number
  reloadKey: number
  title: string
}

function WidgetFrame({
  html,
  initialHeight,
  reloadKey,
  title,
}: WidgetFrameProps): React.ReactElement {
  const { ref: hostRef, isIntersecting: isInViewport } = useIntersectionObserver<HTMLDivElement>({
    threshold: 0.01,
  })
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const blobUrlRef = useRef<string | null>(null)
  const heightRef = useRef(initialHeight)
  const [height, setHeight] = useState(initialHeight)

  useEffect(() => {
    heightRef.current = initialHeight
    setHeight(initialHeight)
  }, [initialHeight, reloadKey])

  useEffect(() => {
    const host = hostRef.current

    if (!host) {
      return undefined
    }

    host.replaceChildren()

    if (!isInViewport) {
      return undefined
    }

    const revokeCurrentBlob = (): void => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current)
        blobUrlRef.current = null
      }
    }

    const createBlobUrl = (): string => URL.createObjectURL(new Blob([html], { type: 'text/html' }))
    const iframe = document.createElement('iframe')
    iframe.className = styles.frame
    iframe.title = title
    iframe.referrerPolicy = 'no-referrer'
    iframe.setAttribute('sandbox', WidgetIframeSandbox)
    iframe.style.height = `${heightRef.current}px`
    iframe.style.opacity = '0'

    let loadCount = 0
    const handleLoad = (): void => {
      loadCount += 1

      if (loadCount === 1) {
        const nextUrl = createBlobUrl()
        revokeCurrentBlob()
        blobUrlRef.current = nextUrl
        iframe.src = nextUrl
        return
      }

      iframe.style.opacity = '1'
      iframe.removeEventListener('load', handleLoad)
    }

    iframe.addEventListener('load', handleLoad)

    const firstUrl = createBlobUrl()
    blobUrlRef.current = firstUrl
    iframe.src = firstUrl
    host.appendChild(iframe)
    iframeRef.current = iframe

    return () => {
      iframe.removeEventListener('load', handleLoad)
      iframe.remove()
      iframeRef.current = null
      revokeCurrentBlob()
    }
  }, [html, isInViewport, reloadKey, title])

  useEffect(() => {
    heightRef.current = height
    if (iframeRef.current) {
      iframeRef.current.style.height = `${height}px`
    }
  }, [height])

  useEffect(() => {
    const handleMessage = (event: MessageEvent): void => {
      const iframeWindow = iframeRef.current?.contentWindow
      if (!iframeWindow || event.source !== iframeWindow) {
        return
      }

      const data = event.data as {
        type?: unknown
        height?: unknown
        prompt?: unknown
        url?: unknown
      }
      if (!data || typeof data !== 'object') {
        return
      }

      if (data.type === 'velaros-widget-resize' && typeof data.height === 'number') {
        const nextHeight = clampHeight(data.height)
        heightRef.current = nextHeight
        setHeight(nextHeight)
        return
      }

      if (data.type === 'velaros-widget-send-prompt') {
        const prompt = readString(data.prompt)
        if (prompt) {
          window.dispatchEvent(
            new CustomEvent('velaros:widget-prompt', { detail: { prompt, title } })
          )
        }
        return
      }

      if (data.type === 'velaros-widget-open-link') {
        const url = readString(data.url)
        if (url) {
          window.open(url, '_blank', 'noopener,noreferrer')
        }
      }
    }

    window.addEventListener('message', handleMessage)
    return () => window.removeEventListener('message', handleMessage)
  }, [title])

  return <div ref={hostRef} className={styles.frameHost} style={{ minHeight: height }} />
}

const WidgetToolRender = memo(function WidgetToolRender({
  block,
}: {
  block: ToolCallBlock
  compact?: boolean
  sessionId?: string
}): React.ReactElement {
  const { locale, t } = useI18n()
  const [isExpanded, setIsExpanded] = useState(false)
  const [showCode, setShowCode] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const title = resolveWidgetTitle(block.args, locale, t('chat.widgetDefaultTitle'))
  const widgetCode = readString(block.args.widget_code)
  const initialHeight = clampHeight(readNumber(block.args.height) ?? DefaultWidgetHeight)
  const html = useMemo(() => (widgetCode ? buildWidgetHtml(widgetCode) : null), [widgetCode])

  if (block.error) {
    return (
      <div className={styles.stateRoot}>
        <WarningCircleIcon size={14} weight="fill" />
        <span>{block.error}</span>
      </div>
    )
  }

  if (!html || !widgetCode) {
    return (
      <div className={styles.stateRoot}>
        <span className={styles.runningDot} aria-hidden="true" />
        <span>{t('chat.widgetLoading')}</span>
      </div>
    )
  }

  return (
    <div className={`${styles.root} ${!isExpanded ? styles.collapsed : ''}`}>
      <div className={styles.toolbar}>
        <button
          type="button"
          className={styles.title}
          title={title}
          aria-expanded={isExpanded}
          aria-label={isExpanded ? t('chat.widgetCollapse') : t('chat.widgetExpand')}
          onClick={() => setIsExpanded((value) => !value)}
        >
          <span className={styles.titleToggle} aria-hidden="true">
            {isExpanded ? <CaretDownIcon size={14} /> : <CaretRightIcon size={14} />}
          </span>
          <span className={styles.titleText}>{title}</span>
        </button>
        <div className={styles.actions}>
          <IconButton
            label={t('chat.widgetReload')}
            size="icon-sm"
            variant="ghost"
            className={styles.actionButton}
            onClick={() => {
              setIsExpanded(true)
              setShowCode(false)
              setReloadKey((value) => value + 1)
            }}
          >
            <ArrowsClockwiseIcon size={14} />
          </IconButton>
          <IconButton
            label={showCode ? t('chat.widgetHideCode') : t('chat.widgetShowCode')}
            size="icon-sm"
            variant={showCode ? 'secondary' : 'ghost'}
            className={styles.actionButton}
            onClick={() => {
              setIsExpanded(true)
              setShowCode((value) => !value)
            }}
          >
            <CodeIcon size={14} />
          </IconButton>
        </div>
      </div>

      {isExpanded && showCode ? (
        <div className={styles.codeSlot}>
          <CopyButton
            value={widgetCode}
            label={t('chat.codeBlockCopy')}
            copiedLabel={t('chat.codeBlockCopied')}
            className={styles.codeCopyButton}
          />
          <SyntaxHighlighter
            language={getWidgetCodeLanguage(widgetCode)}
            style={WidgetCodeTheme}
            wrapLongLines={false}
            customStyle={{ margin: 0, padding: 0, background: 'transparent' }}
            codeTagProps={{ className: styles.codeBody }}
          >
            {widgetCode}
          </SyntaxHighlighter>
        </div>
      ) : isExpanded ? (
        <div className={styles.frameShell}>
          <WidgetFrame
            html={html}
            initialHeight={initialHeight}
            reloadKey={reloadKey}
            title={title}
          />
        </div>
      ) : null}
    </div>
  )
})

ToolRenderRegistry.register('show_widget', WidgetToolRender)

export { WidgetToolRender }

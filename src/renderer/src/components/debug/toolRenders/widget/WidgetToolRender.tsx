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
  --p: #161616;
  --s: #666666;
  --t: #8f8f8f;
  --bg2: #f7f7f8;
  --b: rgba(15, 15, 15, 0.12);
  --color-text-primary: #161616;
  --color-text-secondary: #666666;
  --color-text-tertiary: #8f8f8f;
  --color-text-info: #2563eb;
  --color-text-danger: #dc2626;
  --color-text-success: #15803d;
  --color-text-warning: #d97706;
  --color-background-primary: #ffffff;
  --color-background-secondary: #f7f7f8;
  --color-background-tertiary: rgba(17, 17, 17, 0.045);
  --color-background-info: rgba(37, 99, 235, 0.11);
  --color-background-danger: rgba(220, 38, 38, 0.1);
  --color-background-success: rgba(21, 128, 61, 0.1);
  --color-background-warning: rgba(217, 119, 6, 0.1);
  --color-border-primary: rgba(15, 15, 15, 0.18);
  --color-border-secondary: rgba(15, 15, 15, 0.14);
  --color-border-tertiary: rgba(15, 15, 15, 0.09);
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
svg .c-purple > rect, svg .c-purple > circle, svg .c-purple > ellipse { fill: #eeedfe; stroke: #534ab7; }
svg .c-purple > .th, svg .c-purple > .t { fill: #26215c; }
svg .c-purple > .ts { fill: #534ab7; }
svg .c-teal > rect, svg .c-teal > circle, svg .c-teal > ellipse { fill: #e1f5ee; stroke: #0f6e56; }
svg .c-teal > .th, svg .c-teal > .t { fill: #04342c; }
svg .c-teal > .ts { fill: #0f6e56; }
svg .c-coral > rect, svg .c-coral > circle { fill: #faece7; stroke: #993c1d; }
svg .c-coral > .th, svg .c-coral > .t { fill: #4a1b0c; }
svg .c-coral > .ts { fill: #993c1d; }
svg .c-blue > rect, svg .c-blue > circle { fill: #e6f1fb; stroke: #185fa5; }
svg .c-blue > .th, svg .c-blue > .t { fill: #042c53; }
svg .c-blue > .ts { fill: #185fa5; }
svg .c-green > rect, svg .c-green > circle { fill: #eaf3de; stroke: #3b6d11; }
svg .c-green > .th, svg .c-green > .t { fill: #173404; }
svg .c-green > .ts { fill: #3b6d11; }
svg .c-amber > rect, svg .c-amber > circle { fill: #faeeda; stroke: #854f0b; }
svg .c-amber > .th, svg .c-amber > .t { fill: #412402; }
svg .c-amber > .ts { fill: #854f0b; }
svg .c-gray > rect, svg .c-gray > circle { fill: #f1efe8; stroke: #5f5e5a; }
svg .c-gray > .th, svg .c-gray > .t { fill: #2c2c2a; }
svg .c-gray > .ts { fill: #5f5e5a; }
svg .c-pink > rect, svg .c-pink > circle { fill: #fbeaf0; stroke: #993556; }
svg .c-pink > .th, svg .c-pink > .t { fill: #4b1528; }
svg .c-pink > .ts { fill: #993556; }
svg .c-red > rect, svg .c-red > circle { fill: #fcebeb; stroke: #a32d2d; }
svg .c-red > .th, svg .c-red > .t { fill: #501313; }
svg .c-red > .ts { fill: #a32d2d; }
button { background: transparent; border: .5px solid var(--color-border-secondary); border-radius: var(--border-radius-md); color: var(--color-text-primary); padding: 6px 14px; font-size: 14px; cursor: pointer; font-family: var(--font-sans); }
button:hover { background: var(--color-background-secondary); }
input[type="range"] { -webkit-appearance: none; height: 4px; background: var(--color-border-secondary); border-radius: 2px; outline: none; }
input[type="range"]::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; border-radius: 50%; background: var(--color-text-primary); cursor: pointer; }
input[type="text"], input[type="number"], textarea, select { height: 36px; background: var(--color-background-primary); border: .5px solid var(--color-border-tertiary); border-radius: var(--border-radius-md); color: var(--color-text-primary); padding: 0 10px; font-size: 14px; font-family: var(--font-sans); outline: none; }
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
  const hostRef = useRef<HTMLDivElement | null>(null)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const blobUrlRef = useRef<string | null>(null)
  const [height, setHeight] = useState(initialHeight)

  useEffect(() => {
    setHeight(initialHeight)
  }, [initialHeight, reloadKey])

  useEffect(() => {
    const host = hostRef.current

    if (!host) {
      return undefined
    }

    host.replaceChildren()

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
    iframe.style.height = `${initialHeight}px`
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
  }, [html, initialHeight, reloadKey, title])

  useEffect(() => {
    if (iframeRef.current) {
      iframeRef.current.style.height = `${height}px`
    }
  }, [height])

  useEffect(() => {
    const handleMessage = (event: MessageEvent): void => {
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) {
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
        setHeight(clampHeight(data.height))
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
  const [isExpanded, setIsExpanded] = useState(true)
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

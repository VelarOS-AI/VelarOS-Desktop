import {
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
  useRef,
  useState,
} from 'react'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  BrowserElementSelection,
  BrowserPageNavigationAction,
  BrowserPageZoomOptions,
  BrowserSiteContext,
} from '@shared/types'
import {
  type BrowserPageDisplayState,
  type BrowserWebviewElement,
  EmptyBrowserPageState,
} from '@hooks/chat/browser/browserPageStage.shared'
import { useLatest, useMemoizedFn, useTimerScope } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

const BrowserPageZoomDefaultFactor = 1
const BrowserPageZoomDefaultStep = 0.1
const BrowserPageZoomMinFactor = 0.25
const BrowserPageZoomMaxFactor = 3
const BrowserPageZoomOverlayDurationMs = 2600
const BrowserElementPickerTimeoutMs = 60_000

function clampPageZoomFactor(value: number | undefined, fallback = 1): number {
  if (!isNumber(value)) {
    return fallback
  }

  return Math.min(
    Math.max(Math.round(value * 100) / 100, BrowserPageZoomMinFactor),
    BrowserPageZoomMaxFactor
  )
}

function clampPageZoomStep(value: number | undefined): number {
  if (!isNumber(value)) {
    return BrowserPageZoomDefaultStep
  }

  return Math.min(Math.max(Math.round(value * 100) / 100, 0.05), 0.5)
}

function resolveNextPageZoomFactor(
  options: BrowserPageZoomOptions,
  currentZoomFactor: number
): number {
  const step = clampPageZoomStep(options.step)

  switch (options.action) {
    case 'in':
      return clampPageZoomFactor(currentZoomFactor + step)
    case 'out':
      return clampPageZoomFactor(currentZoomFactor - step)
    case 'reset':
      return BrowserPageZoomDefaultFactor
    case 'set':
      return clampPageZoomFactor(options.zoomFactor)
    default:
      return currentZoomFactor
  }
}

function buildBrowserElementPickerScript(): string {
  return `(() => new Promise((resolve) => {
  const pickerKey = '__velarosElementPickerCancel';
  if (typeof window[pickerKey] === 'function') {
    try { window[pickerKey]('replaced'); } catch {}
  }

  const normalize = (value, max = 500) => String(value || '').replace(/\\s+/g, ' ').trim().slice(0, max);
  const escapeCss = (value) => {
    if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value));
    return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
  };
  const quoteAttr = (value) => String(value).replace(/"/g, '\\\\"');
  const round = (value) => Math.round(Number(value) || 0);
  const boundedAttr = (value) => normalize(value, 180);
  const previousCursor = document.documentElement.style.cursor;
  let done = false;

  const overlay = document.createElement('div');
  overlay.setAttribute('data-velaros-element-picker', 'true');
  Object.assign(overlay.style, {
    position: 'fixed',
    zIndex: '2147483647',
    left: '0',
    top: '0',
    width: '0',
    height: '0',
    pointerEvents: 'none',
    boxSizing: 'border-box',
    border: '2px solid #2563eb',
    borderRadius: '4px',
    background: 'rgba(37, 99, 235, 0.08)',
    boxShadow: '0 0 0 1px rgba(255,255,255,0.92), 0 10px 28px rgba(37,99,235,0.18)',
    transition: 'left 45ms linear, top 45ms linear, width 45ms linear, height 45ms linear',
    display: 'none'
  });
  const badge = document.createElement('div');
  Object.assign(badge.style, {
    position: 'absolute',
    left: '0',
    top: '-26px',
    maxWidth: '360px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    padding: '4px 7px',
    borderRadius: '6px',
    background: '#2563eb',
    color: '#fff',
    font: '12px/1.25 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    boxShadow: '0 8px 20px rgba(15, 23, 42, 0.18)'
  });
  overlay.appendChild(badge);
  document.documentElement.appendChild(overlay);
  document.documentElement.style.cursor = 'crosshair';

  const cleanup = () => {
    window.removeEventListener('mousemove', handleMove, true);
    window.removeEventListener('pointerover', handleMove, true);
    window.removeEventListener('click', handleClick, true);
    window.removeEventListener('keydown', handleKeyDown, true);
    document.documentElement.style.cursor = previousCursor;
    overlay.remove();
    if (window[pickerKey] === cancelFromHost) {
      window[pickerKey] = undefined;
    }
  };

  const finish = (payload) => {
    if (done) return;
    done = true;
    cleanup();
    resolve(payload);
  };

  const cancelFromHost = (reason = 'cancelled') => finish({ cancelled: true, reason });
  window[pickerKey] = cancelFromHost;

  const inferRole = (node) => {
    const explicitRole = normalize(node.getAttribute('role'), 80);
    if (explicitRole) return explicitRole;
    const tagName = node.tagName.toLowerCase();
    if (tagName === 'a') return 'link';
    if (tagName === 'button') return 'button';
    if (tagName === 'select') return 'combobox';
    if (tagName === 'textarea') return 'textbox';
    if (tagName === 'label') return 'label';
    if (tagName === 'summary') return 'button';
    if (tagName === 'input') {
      const type = normalize(node.getAttribute('type')).toLowerCase();
      if (type === 'submit') return 'submit';
      if (type === 'button') return 'button';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      return 'textbox';
    }
    return null;
  };

  const readText = (node) => {
    const tagName = node.tagName.toLowerCase();
    if (['input', 'textarea', 'select'].includes(tagName)) {
      return normalize(
        node.getAttribute('aria-label') ||
        node.getAttribute('placeholder') ||
        node.getAttribute('name') ||
        node.getAttribute('type') ||
        tagName
      );
    }
    return normalize(
      node.innerText ||
      node.textContent ||
      node.getAttribute('aria-label') ||
      node.getAttribute('title') ||
      node.getAttribute('alt')
    );
  };

  const readAttributes = (node) => {
    const attributes = {};
    for (const attr of ['id', 'class', 'name', 'type', 'href', 'role', 'aria-label', 'data-testid', 'data-test', 'data-qa', 'placeholder']) {
      const value = node.getAttribute(attr);
      if (value != null && boundedAttr(value)) attributes[attr] = boundedAttr(value);
    }
    return attributes;
  };

  const buildCssPath = (node) => {
    if (!(node instanceof Element)) return null;
    const id = node.getAttribute('id');
    if (id) return '#' + escapeCss(id);
    for (const attr of ['data-testid', 'data-test', 'data-qa']) {
      const value = node.getAttribute(attr);
      if (value) return node.tagName.toLowerCase() + '[' + attr + '="' + quoteAttr(value) + '"]';
    }
    const name = node.getAttribute('name');
    if (name) return node.tagName.toLowerCase() + '[name="' + quoteAttr(name) + '"]';
    const ariaLabel = node.getAttribute('aria-label');
    if (ariaLabel) return node.tagName.toLowerCase() + '[aria-label="' + quoteAttr(ariaLabel) + '"]';

    const parts = [];
    let current = node;
    while (current && current instanceof Element && parts.length < 5) {
      const parent = current.parentElement;
      const tagName = current.tagName.toLowerCase();
      if (!parent) {
        parts.unshift(tagName);
        break;
      }
      const siblings = Array.from(parent.children).filter((child) => child.tagName === current.tagName);
      const index = siblings.indexOf(current) + 1;
      parts.unshift(siblings.length > 1 ? tagName + ':nth-of-type(' + index + ')' : tagName);
      current = parent;
    }
    return parts.join(' > ') || null;
  };

  const preferredElement = (element) => {
    if (!(element instanceof Element)) return null;
    if (element.closest('[data-velaros-element-picker="true"]')) return null;
    const actionable = element.closest('button, a[href], input, textarea, select, option, label, summary, [role="button"], [role="link"], [role="menuitem"], [role="option"], [role="tab"], [role="checkbox"], [role="radio"], [contenteditable="true"]');
    return actionable || element;
  };

  const elementFromEvent = (event) => {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    for (const item of path) {
      const candidate = preferredElement(item);
      if (candidate && candidate !== document.documentElement && candidate !== document.body) {
        return candidate;
      }
    }
    return preferredElement(document.elementFromPoint(event.clientX, event.clientY));
  };

  const serializeElement = (node) => {
    const rect = node.getBoundingClientRect();
    const tagName = node.tagName.toLowerCase();
    const role = inferRole(node);
    const text = readText(node);
    const selector = buildCssPath(node);
    const attributes = readAttributes(node);
    const labelText = text || attributes['aria-label'] || attributes.placeholder || attributes.name || selector || tagName;
    return {
      id: 'browser-element-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      url: location.href,
      title: normalize(document.title, 160),
      label: normalize((role || tagName) + (labelText ? ': ' + labelText : ''), 120),
      tagName,
      role,
      text,
      selector,
      attributes,
      rect: {
        x: round(rect.left),
        y: round(rect.top),
        width: Math.max(0, round(rect.width)),
        height: Math.max(0, round(rect.height)),
        centerX: round(rect.left + rect.width / 2),
        centerY: round(rect.top + rect.height / 2)
      },
      viewportWidth: Math.max(1, round(window.innerWidth || document.documentElement.clientWidth || 1)),
      viewportHeight: Math.max(1, round(window.innerHeight || document.documentElement.clientHeight || 1)),
      target: {
        css: selector,
        role,
        text: text || null,
        name: attributes.name || null,
        attributes,
      },
      capturedAt: Date.now()
    };
  };

  function handleMove(event) {
    if (done) return;
    const element = elementFromEvent(event);
    if (!element) return;
    const rect = element.getBoundingClientRect();
    overlay.style.display = 'block';
    overlay.style.left = Math.max(0, round(rect.left)) + 'px';
    overlay.style.top = Math.max(0, round(rect.top)) + 'px';
    overlay.style.width = Math.max(1, round(rect.width)) + 'px';
    overlay.style.height = Math.max(1, round(rect.height)) + 'px';
    badge.textContent = serializeElement(element).label;
  }

  function handleClick(event) {
    if (done) return;
    const element = elementFromEvent(event);
    if (!element) return;
    finish({ cancelled: false, selection: serializeElement(element) });
  }

  function handleKeyDown(event) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    finish({ cancelled: true, reason: 'escape' });
  }

  window.addEventListener('mousemove', handleMove, true);
  window.addEventListener('pointerover', handleMove, true);
  window.addEventListener('click', handleClick, true);
  window.addEventListener('keydown', handleKeyDown, true);

  window.setTimeout(() => finish({ cancelled: true, reason: 'timeout' }), ${BrowserElementPickerTimeoutMs});
}))()`
}

function readPickerString(value: unknown, fallback = ''): string {
  return isString(value) ? value : fallback
}

function readPickerNumber(value: unknown, fallback = 0): number {
  return isNumber(value) && Number.isFinite(value) ? value : fallback
}

function readPickerStringMap(value: unknown): Record<string, string> {
  if (!isPlainObject(value)) {
    return {}
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter((entry): entry is [string, string] => isString(entry[1]))
      .slice(0, 24)
  )
}

function normalizeBrowserElementSelection(value: unknown): Nullable<BrowserElementSelection> {
  if (!isPlainObject(value)) {
    return null
  }

  const selection = isPlainObject(value.selection) ? value.selection : value
  const rect = isPlainObject(selection.rect) ? selection.rect : null
  if (!rect) {
    return null
  }

  const target = isPlainObject(selection.target)
    ? {
        css: isString(selection.target.css) ? selection.target.css : null,
        role: isString(selection.target.role) ? selection.target.role : null,
        text: isString(selection.target.text) ? selection.target.text : null,
        name: isString(selection.target.name) ? selection.target.name : null,
        attributes: readPickerStringMap(selection.target.attributes),
      }
    : null

  return {
    id: readPickerString(selection.id, `browser-element-${Date.now()}`),
    url: readPickerString(selection.url),
    title: readPickerString(selection.title),
    label: readPickerString(selection.label, readPickerString(selection.selector, 'element')),
    tagName: readPickerString(selection.tagName, 'element'),
    role: isString(selection.role) ? selection.role : null,
    text: readPickerString(selection.text),
    selector: isString(selection.selector) ? selection.selector : null,
    attributes: readPickerStringMap(selection.attributes),
    rect: {
      x: readPickerNumber(rect.x),
      y: readPickerNumber(rect.y),
      width: readPickerNumber(rect.width),
      height: readPickerNumber(rect.height),
      centerX: readPickerNumber(rect.centerX),
      centerY: readPickerNumber(rect.centerY),
    },
    viewportWidth: readPickerNumber(selection.viewportWidth, 1),
    viewportHeight: readPickerNumber(selection.viewportHeight, 1),
    target,
    capturedAt: readPickerNumber(selection.capturedAt, Date.now()),
  }
}

interface BrowserPageStageAttachmentControls {
  browserUrlRef: MutableRefObject<Nullable<string>>
  pendingAttachKeyRef: MutableRefObject<Nullable<string>>
  lastAttachKeyRef: MutableRefObject<Nullable<string>>
  clearAttachRetry: () => void
  requestAttachBrowserPage: (options?: { showLoading?: boolean }) => void
}

interface UseBrowserPageStageActionsOptions {
  sessionId: string
  browserContext: Nullable<BrowserSiteContext>
  viewportRef: RefObject<Nullable<HTMLDivElement>>
  webviewRef: RefObject<Nullable<BrowserWebviewElement>>
  onExit?: () => Promise<void> | void
  setPageState: Dispatch<SetStateAction<BrowserPageDisplayState>>
  setPresentationError: Dispatch<SetStateAction<Nullable<string>>>
  resetPageLoadingState: () => void
  attachment: BrowserPageStageAttachmentControls
}

export interface BrowserPageStageActions {
  isCapturing: boolean
  isExiting: boolean
  isNavigating: boolean
  isPickingElement: boolean
  isZooming: boolean
  isZoomOverlayVisible: boolean
  navigationAction: Nullable<BrowserPageNavigationAction>
  pageZoomFactor: number
  navigate: (action: BrowserPageNavigationAction, url?: string) => Promise<void>
  captureScreenshot: () => Promise<void>
  pickElement: () => Promise<Nullable<BrowserElementSelection>>
  setPageZoom: (options: BrowserPageZoomOptions) => Promise<void>
  dismissZoomOverlay: () => void
  exitBrowser: () => Promise<void>
}

export function useBrowserPageStageActions({
  sessionId,
  browserContext,
  viewportRef,
  webviewRef,
  onExit,
  setPageState,
  setPresentationError,
  resetPageLoadingState,
  attachment,
}: UseBrowserPageStageActionsOptions): BrowserPageStageActions {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const timers = useTimerScope('useBrowserPageStageActions')
  const sessionIdRef = useLatest(sessionId)
  const onExitLatest = useLatest(onExit)

  const [isCapturing, setIsCapturing] = useState(false)
  const isCapturingRef = useLatest(isCapturing)
  const [isPickingElement, setIsPickingElement] = useState(false)
  const isPickingElementRef = useLatest(isPickingElement)
  const [isExiting, setIsExiting] = useState(false)
  const isExitingRef = useLatest(isExiting)
  const [isZooming, setIsZooming] = useState(false)
  const isZoomingRef = useLatest(isZooming)
  const [isZoomOverlayVisible, setIsZoomOverlayVisible] = useState(false)
  const zoomOverlayTimerRef = useRef<Nullable<{ cancel: () => void }>>(null)
  const [pageZoomFactor, setPageZoomFactor] = useState(BrowserPageZoomDefaultFactor)
  const pageZoomFactorRef = useLatest(pageZoomFactor)
  const [navigationAction, setNavigationAction] =
    useState<Nullable<BrowserPageNavigationAction>>(null)
  const navigationActionRef = useLatest(navigationAction)

  const resetStageAfterExit = useMemoizedFn((): void => {
    attachment.clearAttachRetry()
    attachment.pendingAttachKeyRef.current = null
    attachment.lastAttachKeyRef.current = null
    attachment.browserUrlRef.current = null
    zoomOverlayTimerRef.current?.cancel()
    zoomOverlayTimerRef.current = null
    setIsZoomOverlayVisible(false)
    setPageZoomFactor(BrowserPageZoomDefaultFactor)
    setPageState(EmptyBrowserPageState)
    resetPageLoadingState()
    setPresentationError(null)
  })

  const navigate = useMemoizedFn(
    async (action: BrowserPageNavigationAction, url?: string): Promise<void> => {
      if (!browserContext || navigationActionRef.current) {
        return
      }

      const targetSessionId = sessionId
      const nextUrl = url?.trim()
      if (action === 'goto' && !nextUrl) {
        return
      }

      let didNavigate = false
      try {
        setNavigationAction(action)
        const result = Result.unwrap(
          await rendererIpc.browser.navigateBrowserPage(targetSessionId, {
            action,
            url: toOptional(action === 'goto' ? nextUrl : undefined),
          })
        )

        if (sessionIdRef.current === targetSessionId) {
          setPageState({
            canGoBack: result.canGoBack,
            canGoForward: result.canGoForward,
            url: result.url,
            title: result.title,
          })
          setPresentationError(null)
          didNavigate = true
        }
      } catch (err) {
        if (sessionIdRef.current === targetSessionId) {
          messageLatest.current.error({
            title: tLatest.current('browser.navigationFailed'),
            description: AppError.from(err).message,
            showClose: true,
          })
        }
      } finally {
        setNavigationAction(null)
        if (sessionIdRef.current === targetSessionId && didNavigate) {
          attachment.requestAttachBrowserPage()
        }
      }
    }
  )

  const captureScreenshot = useMemoizedFn(async (): Promise<void> => {
    if (!browserContext || isCapturingRef.current) {
      return
    }

    const targetSessionId = sessionId

    const rect = viewportRef.current?.getBoundingClientRect()
    const width = rect ? Math.round(rect.width) : undefined
    const height = rect ? Math.round(rect.height) : undefined

    try {
      setIsCapturing(true)
      const screenshot = Result.unwrap(
        await rendererIpc.browser.captureBrowserPageScreenshot(targetSessionId, {
          width,
          height,
          waitForNetworkIdle: 700,
          waitForDomStable: {
            stableFrames: 5,
            sampleIntervalMs: 80,
            maxWaitMs: 2500,
          },
        })
      )

      if (sessionIdRef.current !== targetSessionId) {
        return
      }

      messageLatest.current.success({
        title: tLatest.current('browser.screenshotSaved'),
        description: screenshot.relativePath,
        actionLabel: tLatest.current('browser.openScreenshot'),
        showClose: true,
        onAction: () => {
          void rendererIpc.workspace.openPath(targetSessionId, screenshot.path)
        },
      })
    } catch (err) {
      if (sessionIdRef.current !== targetSessionId) {
        return
      }

      messageLatest.current.error({
        title: tLatest.current('browser.screenshotFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
    } finally {
      setIsCapturing(false)
      if (sessionIdRef.current === targetSessionId) {
        attachment.requestAttachBrowserPage()
      }
    }
  })

  const pickElement = useMemoizedFn(async (): Promise<Nullable<BrowserElementSelection>> => {
    if (!browserContext || isPickingElementRef.current) {
      return null
    }

    const targetSessionId = sessionId
    const webview = webviewRef.current
    if (!webview?.executeJavaScript) {
      messageLatest.current.error({
        title: tLatest.current('browser.elementPickerFailed'),
        description: tLatest.current('browser.elementPickerUnavailable'),
        showClose: true,
      })
      return null
    }

    try {
      setIsPickingElement(true)
      const result = await Promise.resolve(
        webview.executeJavaScript(buildBrowserElementPickerScript(), true)
      )

      if (sessionIdRef.current !== targetSessionId) {
        return null
      }

      if (isPlainObject(result) && result.cancelled === true) {
        return null
      }

      const selection = normalizeBrowserElementSelection(result)
      if (!selection) {
        return null
      }

      messageLatest.current.success({
        title: tLatest.current('browser.elementPickerSelected'),
        description: selection.label,
        showClose: true,
      })
      return selection
    } catch (err) {
      if (sessionIdRef.current !== targetSessionId) {
        return null
      }

      messageLatest.current.error({
        title: tLatest.current('browser.elementPickerFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
      return null
    } finally {
      setIsPickingElement(false)
      if (sessionIdRef.current === targetSessionId) {
        attachment.requestAttachBrowserPage()
      }
    }
  })

  const dismissZoomOverlay = useMemoizedFn((): void => {
    zoomOverlayTimerRef.current?.cancel()
    zoomOverlayTimerRef.current = null
    setIsZoomOverlayVisible(false)
  })

  const showZoomOverlay = useMemoizedFn((): void => {
    zoomOverlayTimerRef.current?.cancel()
    setIsZoomOverlayVisible(true)
    zoomOverlayTimerRef.current = timers.after(
      BrowserPageZoomOverlayDurationMs,
      () => {
        zoomOverlayTimerRef.current = null
        setIsZoomOverlayVisible(false)
      },
      { label: 'browser.zoom.overlay.hide' }
    )
  })

  const readCurrentZoomFactor = useMemoizedFn(async (): Promise<number> => {
    const webview = webviewRef.current
    if (!webview?.getZoomFactor) {
      return pageZoomFactorRef.current
    }

    try {
      return clampPageZoomFactor(await Promise.resolve(webview.getZoomFactor()))
    } catch (error) {
      Log.tag('useBrowserPageStageActions').debug('读取浏览器缩放比例失败，使用本地记录', {
        error,
      })
      return pageZoomFactorRef.current
    }
  })

  const setPageZoom = useMemoizedFn(async (options: BrowserPageZoomOptions): Promise<void> => {
    if (!browserContext || isZoomingRef.current) {
      return
    }

    const targetSessionId = sessionId
    const webview = webviewRef.current
    if (!webview?.setZoomFactor) {
      messageLatest.current.error({
        title: tLatest.current('browser.zoomFailed'),
        description: tLatest.current('browser.zoomUnavailable'),
        showClose: true,
      })
      return
    }

    try {
      setIsZooming(true)
      const currentZoomFactor = await readCurrentZoomFactor()
      const nextZoomFactor = resolveNextPageZoomFactor(options, currentZoomFactor)
      await Promise.resolve(webview.setZoomFactor(nextZoomFactor))

      if (sessionIdRef.current !== targetSessionId) {
        return
      }

      setPageZoomFactor(nextZoomFactor)
      showZoomOverlay()
    } catch (err) {
      if (sessionIdRef.current !== targetSessionId) {
        return
      }

      messageLatest.current.error({
        title: tLatest.current('browser.zoomFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
    } finally {
      setIsZooming(false)
    }
  })

  const exitBrowser = useMemoizedFn(async (): Promise<void> => {
    if (isExitingRef.current) {
      return
    }

    const targetSessionId = sessionId

    try {
      setIsExiting(true)
      const exitBrowserCustom = onExitLatest.current
      if (exitBrowserCustom) {
        await exitBrowserCustom()
      } else {
        Result.unwrap(await rendererIpc.workspace.leaveBrowserSite(targetSessionId))
      }

      if (sessionIdRef.current !== targetSessionId) {
        return
      }

      resetStageAfterExit()
    } catch (err) {
      if (sessionIdRef.current !== targetSessionId) {
        return
      }

      messageLatest.current.error({
        title: tLatest.current('browser.exitFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
    } finally {
      setIsExiting(false)
    }
  })

  return {
    isCapturing,
    isExiting,
    isNavigating: isPresent(navigationAction),
    isPickingElement,
    isZooming,
    isZoomOverlayVisible,
    navigationAction,
    pageZoomFactor,
    navigate,
    captureScreenshot,
    pickElement,
    setPageZoom,
    dismissZoomOverlay,
    exitBrowser,
  }
}

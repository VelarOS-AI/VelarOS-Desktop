// 域：浏览器舞台的**动作面**（导航 / 截图 / 元素拾取 / 视口 / 缩放 / 退出）。装配根见 useBrowserPageStage。
//
// ## 组织（读的顺序）
//  1. **注入脚本模板**（本文件前 3/4 是两段发到页面里跑的 JS 字符串）：缩放输入桥 + 元素拾取器；
//  2. **动作 hook 本体**（`useBrowserPageStageActions`）：每个动作一段 `useMemoizedFn`；
//  3. **宿主侧输入监听 effect**：与注入脚本对称的另一条缩放输入路径。
//
// ## 并发与时序（本文件最贵的一类 bug 都在这里）
//  - **每个 async 动作都要用 `isCurrentBrowserStageScope(targetSessionId, targetScopeId)` 回查身份**：
//    动作发起时把 (sessionId, scopeId) 抄进局部量，`await` 回来后与最新 ref 比对；用户在这几百毫秒里
//    可能已切了会话/站点，把结果写进去就是串台。**新加动作必须照抄这个形状**——包括 `finally` 里的
//    `setIsXxx(false)`，那一步同样不能写进别人的舞台。
//  - **视口设置是"附着 → 设置"两段**，且第一次 not-ready 会**清 `lastAttachKeyRef` 重来一轮**
//    （`for attempt < 2`）：主进程 webContents 可能刚重建，附着缓存还指着旧的。两次都失败才请求
//    带 loading 的重附着，不弹错——这是正常的重建窗口，不是故障。
//  - **退出会把附着缓存整组清空**（`resetStageAfterExit`）：留着旧 attachKey 会让下一次进站直接命中
//    去重、永远不附着。
//
// ## 页面注入的信任边界（安全）
//  两段脚本都在**目标页面**的上下文里跑，结果经 `console` 前缀消息回传。页面里的任何脚本都能伪造这些
//  前缀，所以回传值一律经 `normalizeBrowserElementSelection` / `readBrowserZoomInputAction` 归一
//  （见 browserPageStage.pure）——**不要在这里直接消费 `JSON.parse` 的结果**。
//  影响面止于「一次伪造的选择/缩放动作」，不含任何权限提升，因此选择的是归一化而非签名。
//
// ## 非显然的妥协
//  - **缩放输入有两条路**：注入脚本里的（页面内 wheel/键盘）与宿主 effect 里的（webview 元素上的
//    wheel/键盘）。两份看似重复的节流逻辑必须都在——BrowserView 模式下拿不到页面事件，webview 模式下
//    页面又会先吃掉事件；靠 `BrowserPageZoomInputDedupeMs` 去重两路的重复触发。
//  - **`isBrowserPageNotReadyError` 按错误文案匹配**：主进程该错误目前没有稳定 code，只能认消息。
//    主进程一旦改这句文案，这里的重试链会静默退化成"弹一次错"——给该错误定 code 是欠账（§2.1）。
import {
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from 'react'

import {
  isPlainObject,
  isPresent,
  isTrue,
  Log,
  optionalWhen,
  optionalWhenLazy,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import {
  type BrowserElementSelection,
  type BrowserPageNavigationAction,
  type BrowserPageZoomOptions,
  type BrowserScreenshotArtifact,
  type BrowserSiteContext,
  type BrowserViewportOptions,
} from '@velaros-ai/velaros/browser/contracts'
import { browserScreenshotPolicy } from '@velaros-ai/velaros/browser/renderer'

import { useLatest, useMemoizedFn, useTimerScope } from '@/hooks/generic'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

import {
  BrowserElementPickerConsolePrefix,
  BrowserPageZoomDefaultFactor,
  BrowserPageZoomInputConsolePrefix,
  BrowserPageZoomInputDedupeMs,
  BrowserPageZoomOverlayDurationMs,
  BrowserPageZoomWheelCooldownMs,
  BrowserPageZoomWheelGestureResetMs,
  BrowserPageZoomWheelMinDelta,
  BrowserPageZoomWheelThreshold,
  clampPageZoomFactor,
  hasBrowserPageZoomModifier,
  isBrowserPageZoomTypingTarget,
  normalizeBrowserElementSelection,
  normalizeBrowserPageZoomWheelDelta,
  readBrowserPageZoomKeyAction,
  readBrowserZoomInputAction,
  readWebviewConsoleMessage,
  resolveNextPageZoomFactor,
} from './browserPageStage.pure'
import {
  type BrowserPageDisplayState,
  type BrowserScreenshotShutter,
  type BrowserWebviewElement,
  EmptyBrowserPageState,
} from './browserPageStage.shared'
import { injectBrowserWebviewScript } from './browserWebviewScriptInjection'

const log = Log.tag('browser-page-stage-actions')

const BrowserViewportAttachRetryLimit = 25
const BrowserViewportAttachRetryDelayMs = 80
const BrowserPageZoomInputBridgeInjectionKey = 'page-zoom-input-bridge'

function isBrowserPageNotReadyError(error: unknown): boolean {
  return AppError.from(error).message.includes('内嵌浏览器页面还没有准备好')
}

interface BrowserElementPickOptions {
  onSelection?: (selection: BrowserElementSelection) => void
}

function buildBrowserPageZoomInputBridgeScript(): string {
  const consolePrefix = JSON.stringify(BrowserPageZoomInputConsolePrefix)

  return `(() => {
  const bridgeKey = '__velarosPageZoomInputBridge';
  if (window[bridgeKey]?.dispose) {
    try { window[bridgeKey].dispose(); } catch {}
  }

  const wheelZoomThreshold = ${BrowserPageZoomWheelThreshold};
  const wheelZoomMinDelta = ${BrowserPageZoomWheelMinDelta};
  const wheelZoomCooldownMs = ${BrowserPageZoomWheelCooldownMs};
  const wheelGestureResetMs = ${BrowserPageZoomWheelGestureResetMs};
  let lastWheelEmitAt = 0;
  let wheelDeltaBucket = 0;
  let wheelDirection = 0;
  let wheelGestureTimer = 0;

  const isTypingTarget = (target) =>
    target instanceof Element && !!target.closest('input, textarea, [contenteditable="true"]');

  const hasZoomModifier = (event) => event.metaKey || event.ctrlKey;

  const emitZoom = (type, action) => {
    try {
      console.log(${consolePrefix} + JSON.stringify({ type, action }));
    } catch {}
  };

  const normalizeWheelDelta = (event) => {
    const scale = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? (window.innerHeight || 800) : 1;
    return event.deltaY * scale;
  };

  const resetWheelGestureSoon = () => {
    window.clearTimeout(wheelGestureTimer);
    wheelGestureTimer = window.setTimeout(() => {
      wheelDeltaBucket = 0;
      wheelDirection = 0;
      wheelGestureTimer = 0;
    }, wheelGestureResetMs);
  };

  const handleWheel = (event) => {
    if (!hasZoomModifier(event) || event.altKey || isTypingTarget(event.target)) return;

    event.preventDefault();
    event.stopPropagation();

    const delta = normalizeWheelDelta(event);
    const absDelta = Math.abs(delta);
    if (absDelta < wheelZoomMinDelta) {
      resetWheelGestureSoon();
      return;
    }

    const direction = delta < 0 ? -1 : 1;
    if (wheelDirection && direction !== wheelDirection) {
      wheelDeltaBucket = 0;
    }
    wheelDirection = direction;
    wheelDeltaBucket += absDelta;
    resetWheelGestureSoon();

    const now = performance.now();
    if (wheelDeltaBucket < wheelZoomThreshold || now - lastWheelEmitAt < wheelZoomCooldownMs) return;

    wheelDeltaBucket = 0;
    lastWheelEmitAt = now;
    emitZoom('zoom-wheel', direction < 0 ? 'in' : 'out');
  };

  const readKeyboardZoomAction = (event) => {
    if (!hasZoomModifier(event) || event.altKey || isTypingTarget(event.target)) return null;

    const key = event.key;
    const code = event.code;
    if (key === '+' || key === '=' || code === 'Equal' || code === 'NumpadAdd') return 'in';
    if (key === '-' || key === '_' || code === 'Minus' || code === 'NumpadSubtract') return 'out';
    if (key === '0' || code === 'Digit0' || code === 'Numpad0') return 'reset';
    return null;
  };

  const handleKeyDown = (event) => {
    const action = readKeyboardZoomAction(event);
    if (!action) return;

    event.preventDefault();
    event.stopPropagation();
    emitZoom('zoom-key', action);
  };

  window.addEventListener('wheel', handleWheel, { capture: true, passive: false });
  window.addEventListener('keydown', handleKeyDown, true);
  window[bridgeKey] = {
    dispose: () => {
      window.clearTimeout(wheelGestureTimer);
      window.removeEventListener('wheel', handleWheel, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    }
  };

  return true;
})()`
}

function buildBrowserElementPickerScript(): string {
  const consolePrefix = JSON.stringify(BrowserElementPickerConsolePrefix)

  return `(() => new Promise((resolve) => {
  const pickerFinishKey = '__velarosElementPickerFinish';
  const pickerCancelKey = '__velarosElementPickerCancel';
  const pickerStateKey = '__velarosElementPickerState';
  if (typeof window[pickerFinishKey] === 'function') {
    try { window[pickerFinishKey]('replaced'); } catch {}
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
  const trueClickUsesMetaKey = /mac|iphone|ipad|ipod/i.test(String(navigator.platform || navigator.userAgent || ''));
  let done = false;
  let trueClickMode = false;
  const state = {
    active: true,
    reason: null,
    version: 0,
    lastSelection: null,
    interactionSteps: [],
    startedAt: Date.now()
  };
  window[pickerStateKey] = state;
  let lastPointerPoint = null;
  let highlightFrame = 0;
  let highlightPollId = 0;
  let mutationObserver = null;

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
    window.removeEventListener('pointerdown', handlePointerBoundary, true);
    window.removeEventListener('mousedown', handlePointerBoundary, true);
    window.removeEventListener('pointerup', handlePointerBoundary, true);
    window.removeEventListener('mouseup', handlePointerBoundary, true);
    window.removeEventListener('click', handleClick, true);
    window.removeEventListener('keydown', handleKeyDown, true);
    window.removeEventListener('keyup', handleKeyUp, true);
    if (highlightFrame) {
      window.cancelAnimationFrame(highlightFrame);
      highlightFrame = 0;
    }
    if (highlightPollId) {
      window.clearInterval(highlightPollId);
      highlightPollId = 0;
    }
    mutationObserver?.disconnect();
    document.documentElement.style.cursor = previousCursor;
    overlay.remove();
    if (window[pickerFinishKey] === finish) {
      window[pickerFinishKey] = undefined;
    }
    if (window[pickerCancelKey] === finish) {
      window[pickerCancelKey] = undefined;
    }
  };

  const buildPayload = (reason) => ({
    cancelled: !state.lastSelection && reason !== 'manual',
    reason,
    selection: state.lastSelection,
    interactionSteps: state.interactionSteps.slice(),
    version: state.version
  });

  function finish(reason = 'manual') {
    if (done) return buildPayload(reason);
    done = true;
    state.active = false;
    state.reason = reason;
    cleanup();
    const payload = buildPayload(reason);
    resolve(payload);
    return payload;
  }

  window[pickerFinishKey] = finish;
  window[pickerCancelKey] = finish;

  const hasTrueClickModifier = (event) => trueClickUsesMetaKey ? event.metaKey : event.ctrlKey;
  const isTrueClickModifierKey = (event) => trueClickUsesMetaKey
    ? event.key === 'Meta'
    : event.key === 'Control';

  const setTrueClickMode = (next) => {
    if (trueClickMode === next) return;
    trueClickMode = next;
    document.documentElement.style.cursor = trueClickMode ? previousCursor : 'crosshair';
    if (trueClickMode) {
      overlay.style.display = 'none';
      return;
    }
    requestHighlightRefresh();
  };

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
    for (const attr of ['id', 'class', 'name', 'type', 'href', 'role', 'aria-label', 'title', 'data-testid', 'data-test', 'data-qa', 'placeholder']) {
      const value = node.getAttribute(attr);
      if (value != null && boundedAttr(value)) attributes[attr] = boundedAttr(value);
    }
    return attributes;
  };

  const popupTriggerPattern = /\\b(menu|dropdown|popup|popover|listbox|combobox|select|quality|speed|setting|caption|subtitle|more|expand|toggle|trigger|control|btn)\\b|清晰度|画质|倍速|字幕|设置|更多|展开|下拉|自动|流畅|高清|高码率/i;
  const popupSurfacePattern = /\\b(menu|dropdown|popup|popover|tooltip|panel|listbox|dialog|select-list|quality-menu|speed-menu|setting-panel)\\b|菜单|弹层|浮层|选项/i;

  const readInteractionDescriptor = (node) => normalize([
    node.getAttribute('role'),
    node.getAttribute('aria-haspopup'),
    node.getAttribute('aria-expanded'),
    node.getAttribute('aria-controls'),
    node.getAttribute('popovertarget'),
    node.getAttribute('data-state'),
    node.getAttribute('class'),
    node.getAttribute('id'),
    node.getAttribute('title'),
    node.getAttribute('aria-label'),
    readText(node)
  ].filter(Boolean).join(' '), 700);

  const isInsidePopupSurface = (node) => {
    let current = node.parentElement;
    while (current && current !== document.body && current !== document.documentElement) {
      const role = normalize(current.getAttribute('role')).toLowerCase();
      const descriptor = normalize([
        role,
        current.getAttribute('class'),
        current.getAttribute('id'),
        current.getAttribute('data-state')
      ].filter(Boolean).join(' '), 500);
      if (['menu', 'listbox', 'dialog', 'tooltip'].includes(role) || popupSurfacePattern.test(descriptor)) {
        return true;
      }
      current = current.parentElement;
    }
    return false;
  };

  const shouldRefreshAfterClick = (node) => {
    if (!(node instanceof Element)) return false;
    const role = normalize(inferRole(node)).toLowerCase();
    if (['menuitem', 'option'].includes(role) || isInsidePopupSurface(node)) return false;

    const descriptor = readInteractionDescriptor(node);
    const rect = node.getBoundingClientRect();
    const compactControl = rect.width <= 220 && rect.height <= 90;
    const hasPopupContract =
      node.hasAttribute('aria-haspopup') ||
      node.hasAttribute('aria-expanded') ||
      node.hasAttribute('popovertarget');

    return hasPopupContract || (popupTriggerPattern.test(descriptor) && compactControl);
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

  const actionableSelector = 'button, a[href], input, textarea, select, option, label, summary, [aria-haspopup], [aria-expanded], [popovertarget], [role="button"], [role="link"], [role="menuitem"], [role="option"], [role="tab"], [role="checkbox"], [role="radio"], [contenteditable="true"]';

  const isActionableElement = (node) =>
    node instanceof Element && node.matches(actionableSelector);

  const preferredElement = (element) => {
    if (!(element instanceof Element)) return null;
    if (element.closest('[data-velaros-element-picker="true"]')) return null;
    const actionable = element.closest(actionableSelector);
    return actionable || element;
  };

  const isPointTargetCandidate = (node, point) => {
    if (!(node instanceof Element)) return false;
    if (node === document.documentElement || node === document.body) return false;
    if (node.closest('[data-velaros-element-picker="true"]')) return false;

    const rect = node.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    if (point && (point.x < rect.left || point.x > rect.right || point.y < rect.top || point.y > rect.bottom)) return false;

    const style = window.getComputedStyle(node);
    return style.visibility !== 'hidden' && style.display !== 'none' && style.pointerEvents !== 'none';
  };

  const isCompactPointTarget = (node, point) => {
    if (!isPointTargetCandidate(node, point)) return false;
    const rect = node.getBoundingClientRect();
    const text = readText(node);
    const maxWidth = Math.min(Math.max(240, window.innerWidth * 0.72), 760);
    return rect.width <= maxWidth && rect.height <= 96 && (text || inferRole(node) || node.tagName);
  };

  const isChoiceGroupContainer = (node) => {
    if (!(node instanceof Element)) return false;

    const tagName = node.tagName.toLowerCase();
    const role = normalize(node.getAttribute('role')).toLowerCase();
    const isGroup =
      ['ul', 'ol', 'nav', 'menu'].includes(tagName) ||
      ['list', 'menu', 'menubar', 'listbox', 'toolbar', 'navigation', 'tablist'].includes(role);
    if (!isGroup) return false;

    let choiceCount = 0;
    for (const child of Array.from(node.children)) {
      if (!(child instanceof Element)) continue;
      const childRect = child.getBoundingClientRect();
      if (childRect.width < 4 || childRect.height < 4) continue;
      if (readText(child) || child.querySelector(actionableSelector)) {
        choiceCount += 1;
      }
      if (choiceCount > 1) return true;
    }

    return false;
  };

  const isPopupPointTarget = (node) => {
    const descriptor = readInteractionDescriptor(node);
    return (
      isInsidePopupSurface(node) ||
      popupSurfacePattern.test(descriptor) ||
      /\\b(item|option|menu-item|quality|speed|line|row)\\b|清晰度|画质|倍速|字幕|流畅|高清|标清/i.test(descriptor)
    );
  };

  const scorePointTarget = (node, leaf) => {
    const rect = node.getBoundingClientRect();
    const role = normalize(inferRole(node)).toLowerCase();
    const area = Math.max(1, rect.width * rect.height);
    const popupTarget = isPopupPointTarget(node);
    let score = 0;

    if (isChoiceGroupContainer(node)) score -= 1000;
    if (isActionableElement(node)) score += 420;
    if (['button', 'link', 'menuitem', 'option', 'tab', 'checkbox', 'radio'].includes(role)) score += 280;
    if (popupTarget) score += 120;
    if (popupTarget && rect.width >= 64 && rect.height >= 22 && rect.height <= 96) score += 90;
    if (readText(node)) score += 30;
    if (node === leaf) score += 35;
    score -= Math.min(area / 900, 180);

    return score;
  };

  const choosePopupPointTarget = (leaf, point) => {
    const candidates = [];
    let current = leaf;
    while (current && current instanceof Element && current !== document.documentElement) {
      if (!isCompactPointTarget(current, point)) {
        current = current.parentElement;
        continue;
      }

      const text = readText(current);
      if (!isChoiceGroupContainer(current) && (isPopupPointTarget(current) || isActionableElement(current) || text)) {
        candidates.push(current);
      }
      current = current.parentElement;
    }

    if (candidates.length === 0) {
      return null;
    }

    return candidates
      .sort((left, right) => {
        return scorePointTarget(right, leaf) - scorePointTarget(left, leaf);
      })[0];
  };

  const isVisiblePointChild = (node, point) => {
    if (!(node instanceof Element)) return false;
    if (node.closest('[data-velaros-element-picker="true"]')) return false;

    const rect = node.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    if (point.x < rect.left || point.x > rect.right || point.y < rect.top || point.y > rect.bottom) return false;

    const style = window.getComputedStyle(node);
    return style.visibility !== 'hidden' && style.display !== 'none';
  };

  const findDeepestChildAtPoint = (node, point) => {
    let best = null;
    for (const child of Array.from(node.children)) {
      if (!isVisiblePointChild(child, point)) continue;
      const deeper = findDeepestChildAtPoint(child, point);
      best = deeper || child;
    }
    return best;
  };

  const fineChildAtPoint = (node, point) => {
    const child = findDeepestChildAtPoint(node, point);
    if (!child || child === node) return null;
    return choosePopupPointTarget(child, point) || preferredElement(child);
  };

  const elementFromPointCoordinates = (x, y) => {
    const point = { x, y };
    const stack = typeof document.elementsFromPoint === 'function'
      ? document.elementsFromPoint(x, y)
      : [document.elementFromPoint(x, y)].filter(Boolean);

    for (const item of stack) {
      if (!(item instanceof Element) || !isPointTargetCandidate(item, point)) continue;
      if (isChoiceGroupContainer(item)) {
        const fineChild = fineChildAtPoint(item, point);
        if (fineChild) return fineChild;
        continue;
      }
      const popupTarget = choosePopupPointTarget(item, point);
      if (popupTarget) return popupTarget;
      const preferred = preferredElement(item);
      if (preferred && !isChoiceGroupContainer(preferred)) return preferred;
    }

    const fallback = preferredElement(document.elementFromPoint(x, y));
    if (!fallback || isChoiceGroupContainer(fallback)) return null;
    return fallback;
  };

  const elementFromEvent = (event) => {
    const pointTarget = elementFromPointCoordinates(event.clientX, event.clientY);
    if (pointTarget) return pointTarget;

    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    for (const item of path) {
      const candidate = preferredElement(item);
      if (candidate && candidate !== document.documentElement && candidate !== document.body) {
        return candidate;
      }
    }
    return preferredElement(document.elementFromPoint(event.clientX, event.clientY));
  };

  const rememberPointer = (event) => {
    if (typeof event.clientX !== 'number' || typeof event.clientY !== 'number') return;
    lastPointerPoint = { x: event.clientX, y: event.clientY };
  };

  const elementFromLastPointer = () => {
    if (!lastPointerPoint) return null;
    return elementFromPointCoordinates(lastPointerPoint.x, lastPointerPoint.y);
  };

  const serializeElement = (node) => {
    const rect = node.getBoundingClientRect();
    const tagName = node.tagName.toLowerCase();
    const role = inferRole(node);
    const text = readText(node);
    const selector = buildCssPath(node);
    const attributes = readAttributes(node);
    const fallbackLabel = role || tagName;
    const labelText = text || attributes['aria-label'] || attributes.title || attributes.placeholder || attributes.name || fallbackLabel;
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

  const emitSelection = (selection) => {
    try {
      console.debug(${consolePrefix} + JSON.stringify({
        type: 'selection',
        version: state.version,
        selection
      }));
    } catch {}
  };

  const recordSelection = (element, action) => {
    const snapshot = serializeElement(element);
    const step = {
      ...snapshot,
      action,
      sequence: state.interactionSteps.length + 1
    };
    state.interactionSteps.push(step);
    const selection = {
      ...snapshot,
      interactionSteps: state.interactionSteps.slice()
    };
    state.version += 1;
    state.lastSelection = selection;
    emitSelection(selection);
    return selection;
  };

  const updateHighlight = (element) => {
    if (trueClickMode) return;
    const rect = element.getBoundingClientRect();
    overlay.style.display = 'block';
    overlay.style.left = Math.max(0, round(rect.left)) + 'px';
    overlay.style.top = Math.max(0, round(rect.top)) + 'px';
    overlay.style.width = Math.max(1, round(rect.width)) + 'px';
    overlay.style.height = Math.max(1, round(rect.height)) + 'px';
    badge.textContent = serializeElement(element).label;
  };

  function requestHighlightRefresh() {
    if (done || trueClickMode || highlightFrame) return;
    highlightFrame = window.requestAnimationFrame(() => {
      highlightFrame = 0;
      if (done || trueClickMode) return;
      const element = elementFromLastPointer();
      if (element) updateHighlight(element);
    });
  }

  const scheduleDynamicFollowRefresh = () => {
    for (const delay of [0, 80, 180, 360, 700, 1100]) {
      window.setTimeout(requestHighlightRefresh, delay);
    }
  };

  function handleMove(event) {
    if (done) return;
    rememberPointer(event);
    setTrueClickMode(hasTrueClickModifier(event));
    if (trueClickMode) return;
    const element = elementFromEvent(event);
    if (!element) return;
    updateHighlight(element);
  }

  function handlePointerBoundary(event) {
    if (done) return;
    rememberPointer(event);
    setTrueClickMode(hasTrueClickModifier(event));
    if (trueClickMode || event.button !== 0) return;
    const element = elementFromEvent(event);
    if (!element) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    updateHighlight(element);
  }

  function handleClick(event) {
    if (done) return;
    rememberPointer(event);
    setTrueClickMode(hasTrueClickModifier(event));
    const element = elementFromEvent(event);
    if (!element) return;
    const shouldClickThrough = trueClickMode;
    recordSelection(element, shouldClickThrough ? 'click' : 'select');
    if (!shouldClickThrough) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      updateHighlight(element);
      return;
    }

    if (shouldRefreshAfterClick(element)) {
      scheduleDynamicFollowRefresh();
      return;
    }
    scheduleDynamicFollowRefresh();
  }

  function handleKeyDown(event) {
    if (isTrueClickModifierKey(event)) {
      setTrueClickMode(true);
      return;
    }
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    finish('escape');
  }

  function handleKeyUp(event) {
    if (!isTrueClickModifierKey(event)) return;
    setTrueClickMode(false);
    scheduleDynamicFollowRefresh();
  }

  window.addEventListener('mousemove', handleMove, true);
  window.addEventListener('pointerover', handleMove, true);
  window.addEventListener('pointerdown', handlePointerBoundary, true);
  window.addEventListener('mousedown', handlePointerBoundary, true);
  window.addEventListener('pointerup', handlePointerBoundary, true);
  window.addEventListener('mouseup', handlePointerBoundary, true);
  window.addEventListener('click', handleClick, true);
  window.addEventListener('keydown', handleKeyDown, true);
  window.addEventListener('keyup', handleKeyUp, true);
  highlightPollId = window.setInterval(requestHighlightRefresh, 120);
  if (window.MutationObserver) {
    mutationObserver = new MutationObserver(requestHighlightRefresh);
    mutationObserver.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'aria-expanded', 'data-state']
    });
  }

}))()`
}

interface BrowserPageStageAttachmentControls {
  browserUrlRef: MutableRefObject<Nullable<string>>
  pendingAttachKeyRef: MutableRefObject<Nullable<string>>
  lastAttachKeyRef: MutableRefObject<Nullable<string>>
  clearAttachRetry: () => void
  attachBrowserPage: () => Promise<boolean>
  requestAttachBrowserPage: (options?: { showLoading?: boolean }) => void
}

interface UseBrowserPageStageActionsOptions {
  sessionId: string
  scopeId: string
  browserContext: Nullable<BrowserSiteContext>
  viewportRef: RefObject<Nullable<HTMLDivElement>>
  webviewRef: RefObject<Nullable<BrowserWebviewElement>>
  onExit?: () => Promise<void> | void
  onScreenshotCaptured?: (
    sessionId: string,
    screenshot: BrowserScreenshotArtifact
  ) => boolean | Promise<boolean>
  setPageState: Dispatch<SetStateAction<BrowserPageDisplayState>>
  setPresentationError: Dispatch<SetStateAction<Nullable<string>>>
  resetPageLoadingState: () => void
  attachment: BrowserPageStageAttachmentControls
}

interface BrowserPageStageActions {
  isCapturing: boolean
  isExiting: boolean
  isNavigating: boolean
  isPickingElement: boolean
  isSettingViewport: boolean
  isZooming: boolean
  isZoomOverlayVisible: boolean
  navigationAction: Nullable<BrowserPageNavigationAction>
  pageZoomFactor: number
  screenshotShutter: Nullable<BrowserScreenshotShutter>
  navigate: (action: BrowserPageNavigationAction, url?: string) => Promise<void>
  captureScreenshot: () => Promise<void>
  dismissScreenshotShutter: (id: number) => void
  pickElement: (options?: BrowserElementPickOptions) => Promise<Nullable<BrowserElementSelection>>
  stopPickingElement: () => Promise<Nullable<BrowserElementSelection>>
  setViewport: (viewport: BrowserViewportOptions) => Promise<boolean>
  setPageZoom: (options: BrowserPageZoomOptions) => Promise<void>
  dismissZoomOverlay: () => void
  exitBrowser: () => Promise<void>
}

export function useBrowserPageStageActions({
  sessionId,
  scopeId,
  browserContext,
  viewportRef,
  webviewRef,
  onExit,
  onScreenshotCaptured,
  setPageState,
  setPresentationError,
  resetPageLoadingState,
  attachment,
}: UseBrowserPageStageActionsOptions): BrowserPageStageActions {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const timers = useTimerScope('useBrowserPageStageActions')
  const sessionIdRef = useLatest(sessionId)
  const scopeIdRef = useLatest(scopeId)
  const onExitLatest = useLatest(onExit)
  const onScreenshotCapturedLatest = useLatest(onScreenshotCaptured)

  const [isCapturing, setIsCapturing] = useState(false)
  const isCapturingRef = useLatest(isCapturing)
  const [screenshotShutter, setScreenshotShutter] =
    useState<Nullable<BrowserScreenshotShutter>>(null)
  const screenshotShutterIdRef = useRef(0)
  const [isPickingElement, setIsPickingElement] = useState(false)
  const isPickingElementRef = useLatest(isPickingElement)
  const [isExiting, setIsExiting] = useState(false)
  const isExitingRef = useLatest(isExiting)
  const [isZooming, setIsZooming] = useState(false)
  const isZoomingRef = useLatest(isZooming)
  const [isSettingViewport, setIsSettingViewport] = useState(false)
  const isSettingViewportOperationRef = useRef(false)
  const [isZoomOverlayVisible, setIsZoomOverlayVisible] = useState(false)
  const zoomOverlayTimerRef = useRef<Nullable<{ cancel: () => void }>>(null)
  const lastPageZoomInputAtRef = useRef(0)
  const [pageZoomFactor, setPageZoomFactor] = useState(BrowserPageZoomDefaultFactor)
  const pageZoomFactorRef = useLatest(pageZoomFactor)
  const [navigationAction, setNavigationAction] =
    useState<Nullable<BrowserPageNavigationAction>>(null)
  const navigationActionRef = useLatest(navigationAction)
  const isCurrentBrowserStageScope = useMemoizedFn(
    (targetSessionId: string, targetScopeId: string): boolean =>
      sessionIdRef.current === targetSessionId && scopeIdRef.current === targetScopeId
  )

  useEffect(() => {
    zoomOverlayTimerRef.current?.cancel()
    zoomOverlayTimerRef.current = null
    setIsCapturing(false)
    setScreenshotShutter(null)
    setIsPickingElement(false)
    setIsExiting(false)
    setIsSettingViewport(false)
    setIsZooming(false)
    setIsZoomOverlayVisible(false)
    setPageZoomFactor(BrowserPageZoomDefaultFactor)
    setNavigationAction(null)
  }, [scopeId])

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
      if (!browserContext || navigationActionRef.current) return

      const targetSessionId = sessionId
      const targetScopeId = scopeId
      const nextUrl = url?.trim()
      if (action === 'goto' && !nextUrl) return

      let didNavigate = false
      try {
        setNavigationAction(action)
        const result = Result.unwrap(
          await rendererIpc.browser.navigateBrowserPage(targetSessionId, targetScopeId, {
            action,
            url: optionalWhen(action === 'goto', nextUrl),
          })
        )

        if (isCurrentBrowserStageScope(targetSessionId, targetScopeId)) {
          setPageState((previous) => ({
            canGoBack: result.canGoBack,
            canGoForward: result.canGoForward,
            url: result.url,
            title: result.title,
            viewport: previous.viewport,
          }))
          setPresentationError(null)
          didNavigate = true
        }
      } catch (err) {
        if (isCurrentBrowserStageScope(targetSessionId, targetScopeId)) {
          messageLatest.current.error({
            title: tLatest.current('browser.navigationFailed'),
            description: AppError.from(err).message,
            showClose: true,
          })
        }
      } finally {
        if (isCurrentBrowserStageScope(targetSessionId, targetScopeId)) {
          setNavigationAction(null)
        }
        if (isCurrentBrowserStageScope(targetSessionId, targetScopeId) && didNavigate) {
          attachment.requestAttachBrowserPage()
        }
      }
    }
  )

  const captureScreenshot = useMemoizedFn(async (): Promise<void> => {
    if (!browserContext || isCapturingRef.current) return

    const targetSessionId = sessionId
    const targetScopeId = scopeId

    const rect = viewportRef.current?.getBoundingClientRect()
    const width = optionalWhenLazy(rect, () => Math.round(rect!.width))
    const height = optionalWhenLazy(rect, () => Math.round(rect!.height))
    // 按下就闪，截的就是这一刻屏幕上的样子（可视区域、不等页面静下来），像手机截屏
    screenshotShutterIdRef.current += 1
    const shutterId = screenshotShutterIdRef.current
    const developShutter = (
      screenshot: BrowserScreenshotShutter['screenshot'],
      addedToComposer: boolean
    ): void =>
      setScreenshotShutter({
        id: shutterId,
        sessionId: targetSessionId,
        screenshot,
        addedToComposer,
      })

    try {
      setIsCapturing(true)
      developShutter(null, false)
      const screenshot = Result.unwrap(
        await rendererIpc.browser.captureBrowserPageScreenshot(
          targetSessionId,
          targetScopeId,
          browserScreenshotPolicy.buildOptions({
            width,
            height,
            fullPage: false,
            waitForNetworkIdle: false,
            waitForDomStable: false,
          })
        )
      )

      if (!isCurrentBrowserStageScope(targetSessionId, targetScopeId)) return

      let addedToComposer = false
      if (onScreenshotCapturedLatest.current) {
        try {
          addedToComposer = await onScreenshotCapturedLatest.current(targetSessionId, screenshot)
        } catch (error) {
          if (!isCurrentBrowserStageScope(targetSessionId, targetScopeId)) return

          messageLatest.current.error({
            title: tLatest.current('browser.screenshotAttachFailed'),
            description: AppError.from(error).message,
            showClose: true,
          })
        }
      }

      if (!isCurrentBrowserStageScope(targetSessionId, targetScopeId)) return

      // 截好了不弹提示：缩略图就是回执，点它打开
      developShutter(screenshot, addedToComposer)
    } catch (err) {
      if (!isCurrentBrowserStageScope(targetSessionId, targetScopeId)) return

      setScreenshotShutter((current) => (current?.id === shutterId ? null : current))
      messageLatest.current.error({
        title: tLatest.current('browser.screenshotFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
    } finally {
      if (isCurrentBrowserStageScope(targetSessionId, targetScopeId)) {
        setIsCapturing(false)
        attachment.requestAttachBrowserPage()
      }
    }
  })

  const pickElement = useMemoizedFn(
    async (options: BrowserElementPickOptions = {}): Promise<Nullable<BrowserElementSelection>> => {
      if (!browserContext || isPickingElementRef.current) return null

      const targetSessionId = sessionId
      const targetScopeId = scopeId
      const webview = webviewRef.current
      if (!webview?.executeJavaScript) return null

      const handleConsoleMessage = (event: Event): void => {
        const message = readWebviewConsoleMessage(event)
        if (!message.startsWith(BrowserElementPickerConsolePrefix)) return

        try {
          const payload = JSON.parse(message.slice(BrowserElementPickerConsolePrefix.length))
          const selection = normalizeBrowserElementSelection(payload)
          if (selection) {
            if (!isCurrentBrowserStageScope(targetSessionId, targetScopeId)) return
            options.onSelection?.(selection)
          }
        } catch (error) {
          log.debug('解析浏览器元素选择器 console 消息失败，等待最终选择状态', {
            error: String(error),
          })
        }
      }

      try {
        setIsPickingElement(true)
        webview.addEventListener('console-message', handleConsoleMessage)
        const result = await Promise.resolve(
          webview.executeJavaScript(buildBrowserElementPickerScript(), true)
        )

        if (!isCurrentBrowserStageScope(targetSessionId, targetScopeId)) return null

        if (isPlainObject(result) && isTrue(result.cancelled)) return null

        const selection = normalizeBrowserElementSelection(result)
        if (!selection) return null

        options.onSelection?.(selection)
        return selection
      } catch (error) {
        log.debug('浏览器元素选择器执行失败', { error: String(error) })
        return null
      } finally {
        webview.removeEventListener('console-message', handleConsoleMessage)
        if (isCurrentBrowserStageScope(targetSessionId, targetScopeId)) {
          setIsPickingElement(false)
          attachment.requestAttachBrowserPage()
        }
      }
    }
  )

  const stopPickingElement = useMemoizedFn(async (): Promise<Nullable<BrowserElementSelection>> => {
    if (!isPickingElementRef.current) return null

    const targetSessionId = sessionId
    const targetScopeId = scopeId
    const webview = webviewRef.current
    if (!webview?.executeJavaScript) return null

    try {
      const result = await Promise.resolve(
        webview.executeJavaScript(
          "(() => { const finish = window.__velarosElementPickerFinish; return typeof finish === 'function' ? finish('manual') : null; })()",
          true
        )
      )

      if (!isCurrentBrowserStageScope(targetSessionId, targetScopeId)) return null

      return normalizeBrowserElementSelection(result)
    } catch (error) {
      log.debug('读取浏览器元素选择器最终状态失败', { error: String(error) })
      return null
    }
  })

  const dismissZoomOverlay = useMemoizedFn((): void => {
    zoomOverlayTimerRef.current?.cancel()
    zoomOverlayTimerRef.current = null
    setIsZoomOverlayVisible(false)
  })

  const waitForBrowserPageAttachment = useMemoizedFn(async (): Promise<boolean> => {
    for (let attempt = 0; attempt <= BrowserViewportAttachRetryLimit; attempt += 1) {
      if (!isCurrentBrowserStageScope(sessionId, scopeId)) return false

      const didAttach = await attachment.attachBrowserPage()
      if (didAttach) return true
      if (attempt === BrowserViewportAttachRetryLimit) return false

      try {
        await timers.sleep(BrowserViewportAttachRetryDelayMs, {
          label: 'browser.viewport.wait-for-attachment',
        })
      } catch (error) {
        log.debug('等待内嵌浏览器页面附加时生命周期已结束', { error: String(error) })
        return false
      }
    }

    return false
  })

  const setViewport = useMemoizedFn(async (viewport: BrowserViewportOptions): Promise<boolean> => {
    if (!browserContext || isSettingViewportOperationRef.current) return false

    const targetSessionId = sessionId
    const targetScopeId = scopeId
    isSettingViewportOperationRef.current = true

    try {
      setIsSettingViewport(true)
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const didAttach = await waitForBrowserPageAttachment()
        if (!didAttach) {
          attachment.requestAttachBrowserPage({ showLoading: true })
          return false
        }

        try {
          const result = Result.unwrap(
            await rendererIpc.browser.setBrowserViewport(targetSessionId, targetScopeId, viewport)
          )

          if (!isCurrentBrowserStageScope(targetSessionId, targetScopeId)) return false

          setPageState((previous) => ({
            ...previous,
            viewport: {
              ...viewport,
              width: result.width,
              height: result.height,
            },
          }))
          return true
        } catch (err) {
          if (!isCurrentBrowserStageScope(targetSessionId, targetScopeId)) return false

          if (attempt === 0 && isBrowserPageNotReadyError(err)) {
            attachment.lastAttachKeyRef.current = null
            continue
          }
          if (isBrowserPageNotReadyError(err)) {
            attachment.requestAttachBrowserPage({ showLoading: true })
            return false
          }

          messageLatest.current.error({
            title: tLatest.current('browser.viewportFailed'),
            description: AppError.from(err).message,
            showClose: true,
          })
          return false
        }
      }

      return false
    } finally {
      isSettingViewportOperationRef.current = false
      if (isCurrentBrowserStageScope(targetSessionId, targetScopeId)) {
        setIsSettingViewport(false)
      }
    }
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
    if (!webview?.getZoomFactor) return pageZoomFactorRef.current

    try {
      return clampPageZoomFactor(await Promise.resolve(webview.getZoomFactor()))
    } catch (error) {
      log.debug('读取浏览器缩放比例失败，使用本地记录', { error })
      return pageZoomFactorRef.current
    }
  })

  const setPageZoom = useMemoizedFn(async (options: BrowserPageZoomOptions): Promise<void> => {
    if (!browserContext || isZoomingRef.current) return

    const targetSessionId = sessionId
    const targetScopeId = scopeId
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

      if (!isCurrentBrowserStageScope(targetSessionId, targetScopeId)) return

      setPageZoomFactor(nextZoomFactor)
      showZoomOverlay()
    } catch (err) {
      if (!isCurrentBrowserStageScope(targetSessionId, targetScopeId)) return

      messageLatest.current.error({
        title: tLatest.current('browser.zoomFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
    } finally {
      if (isCurrentBrowserStageScope(targetSessionId, targetScopeId)) {
        setIsZooming(false)
      }
    }
  })

  const requestPageZoomFromInput = useMemoizedFn(
    (action: BrowserPageZoomOptions['action']): void => {
      const now = performance.now()
      if (now - lastPageZoomInputAtRef.current < BrowserPageZoomInputDedupeMs) return

      lastPageZoomInputAtRef.current = now
      void setPageZoom({ action })
    }
  )

  const injectPageZoomInputBridge = useMemoizedFn(async (): Promise<void> => {
    if (!browserContext) return

    const webview = webviewRef.current
    if (!webview?.executeJavaScript) return

    try {
      await injectBrowserWebviewScript(
        webview,
        BrowserPageZoomInputBridgeInjectionKey,
        buildBrowserPageZoomInputBridgeScript(),
        true
      )
    } catch (error) {
      log.debug('注入浏览器缩放输入桥接失败', { error })
    }
  })

  useEffect(() => {
    if (!browserContext) return

    const webview = webviewRef.current
    if (!webview) return

    let hostLastWheelEmitAt = 0
    let hostWheelDeltaBucket = 0
    let hostWheelDirection = 0
    let hostWheelGestureTimer: Nullable<ReturnType<typeof timers.after>> = null

    const resetHostWheelGestureSoon = (): void => {
      hostWheelGestureTimer?.cancel()

      hostWheelGestureTimer = timers.after(
        BrowserPageZoomWheelGestureResetMs,
        () => {
          hostWheelDeltaBucket = 0
          hostWheelDirection = 0
          hostWheelGestureTimer = null
        },
        { label: 'browser.zoom.wheel-gesture.reset' }
      )
    }

    const readHostWheelAction = (event: WheelEvent): Nullable<BrowserPageZoomOptions['action']> => {
      if (!hasBrowserPageZoomModifier(event) || isBrowserPageZoomTypingTarget(event.target))
        return null

      const delta = normalizeBrowserPageZoomWheelDelta(event)
      const absDelta = Math.abs(delta)
      if (absDelta < BrowserPageZoomWheelMinDelta) {
        resetHostWheelGestureSoon()
        return null
      }

      const direction = delta < 0 ? -1 : 1
      if (hostWheelDirection && direction !== hostWheelDirection) {
        hostWheelDeltaBucket = 0
      }
      hostWheelDirection = direction
      hostWheelDeltaBucket += absDelta
      resetHostWheelGestureSoon()

      const now = performance.now()
      if (
        hostWheelDeltaBucket < BrowserPageZoomWheelThreshold ||
        now - hostLastWheelEmitAt < BrowserPageZoomWheelCooldownMs
      )
        return null

      hostWheelDeltaBucket = 0
      hostLastWheelEmitAt = now
      return direction < 0 ? 'in' : 'out'
    }

    const handleConsoleMessage = (event: Event): void => {
      const action = readBrowserZoomInputAction(event)
      if (!action) return

      requestPageZoomFromInput(action)
    }
    const handleHostWheel = (event: WheelEvent): void => {
      if (!hasBrowserPageZoomModifier(event) || isBrowserPageZoomTypingTarget(event.target)) return

      event.preventDefault()
      event.stopPropagation()

      const action = readHostWheelAction(event)
      if (!action) return

      requestPageZoomFromInput(action)
    }
    const handleHostKeyDown = (event: KeyboardEvent): void => {
      const action = readBrowserPageZoomKeyAction(event)
      if (!action) return

      event.preventDefault()
      event.stopPropagation()
      requestPageZoomFromInput(action)
    }
    const handleInject = (): void => {
      void injectPageZoomInputBridge()
    }

    webview.addEventListener('console-message', handleConsoleMessage)
    webview.addEventListener('wheel', handleHostWheel, { capture: true, passive: false })
    webview.addEventListener('keydown', handleHostKeyDown, true)
    webview.addEventListener('dom-ready', handleInject)
    void injectPageZoomInputBridge()

    return () => {
      hostWheelGestureTimer?.cancel()
      webview.removeEventListener('console-message', handleConsoleMessage)
      webview.removeEventListener('wheel', handleHostWheel, true)
      webview.removeEventListener('keydown', handleHostKeyDown, true)
      webview.removeEventListener('dom-ready', handleInject)
    }
  }, [browserContext, injectPageZoomInputBridge, requestPageZoomFromInput, timers, webviewRef])

  const exitBrowser = useMemoizedFn(async (): Promise<void> => {
    if (isExitingRef.current) return

    const targetSessionId = sessionId
    const targetScopeId = scopeId

    try {
      setIsExiting(true)
      const exitBrowserCustom = onExitLatest.current
      if (exitBrowserCustom) {
        await exitBrowserCustom()
      } else {
        Result.unwrap(await rendererIpc.browser.leaveBrowserSite(targetSessionId))
      }

      if (!isCurrentBrowserStageScope(targetSessionId, targetScopeId)) return

      resetStageAfterExit()
    } catch (err) {
      if (!isCurrentBrowserStageScope(targetSessionId, targetScopeId)) return

      messageLatest.current.error({
        title: tLatest.current('browser.exitFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
    } finally {
      if (isCurrentBrowserStageScope(targetSessionId, targetScopeId)) {
        setIsExiting(false)
      }
    }
  })

  /** 缩略图滑走了：只收这一次的，后来又按了一次就留着新的。 */
  const dismissScreenshotShutter = useMemoizedFn((id: number): void => {
    setScreenshotShutter((current) => (current?.id === id ? null : current))
  })

  return {
    isCapturing,
    isExiting,
    isNavigating: isPresent(navigationAction),
    isPickingElement,
    isSettingViewport,
    isZooming,
    isZoomOverlayVisible,
    navigationAction,
    pageZoomFactor,
    screenshotShutter,
    navigate,
    captureScreenshot,
    dismissScreenshotShutter,
    pickElement,
    stopPickingElement,
    setViewport,
    setPageZoom,
    dismissZoomOverlay,
    exitBrowser,
  }
}

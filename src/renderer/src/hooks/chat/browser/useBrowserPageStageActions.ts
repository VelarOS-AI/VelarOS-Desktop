import {
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from 'react'

import { buildBrowserScreenshotOptions } from '@velaros/core/utils/BrowserScreenshotPolicy'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  BrowserElementSelection,
  BrowserElementSelectionStep,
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
const log = Log.tag('browser-page-stage-actions')
const BrowserElementPickerConsolePrefix = '__VELAROS_ELEMENT_PICKER__:'
const BrowserPageZoomInputConsolePrefix = '__VELAROS_PAGE_ZOOM_INPUT__:'
const BrowserPageZoomWheelConsolePrefix = '__VELAROS_PAGE_ZOOM_WHEEL__:'
const BrowserPageZoomInputDedupeMs = 80
const BrowserPageZoomWheelThreshold = 10
const BrowserPageZoomWheelMinDelta = 0.75
const BrowserPageZoomWheelCooldownMs = 90
const BrowserPageZoomWheelGestureResetMs = 160

interface BrowserElementPickOptions {
  onSelection?: (selection: BrowserElementSelection) => void
}

function buildBrowserPageZoomInputBridgeScript(): string {
  const consolePrefix = JSON.stringify(BrowserPageZoomInputConsolePrefix)

  return `(() => {
  const bridgeKey = '__velarosPageZoomInputBridge';
  const legacyBridgeKey = '__velarosPageZoomWheelBridge';
  for (const key of [bridgeKey, legacyBridgeKey]) {
    if (window[key]?.dispose) {
      try { window[key].dispose(); } catch {}
    }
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

function readPickerString(value: any, fallback = ''): string {
  return isString(value) ? value : fallback
}

function readPickerNumber(value: any, fallback = 0): number {
  return isFiniteNumber(value) ? value : fallback
}

function readPickerStringMap(value: any): Record<string, string> {
  if (!isPlainObject(value)) {
    return {}
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter((entry): entry is [string, string] => isString(entry[1]))
      .slice(0, 24)
  )
}

type BrowserElementSelectionBase = Omit<BrowserElementSelection, 'interactionSteps'>

function readWebviewConsoleMessage(event: Event): string {
  const message = (event as Event & { message?: any }).message

  return isString(message) ? message : ''
}

function readBrowserZoomInputAction(event: Event): Nullable<BrowserPageZoomOptions['action']> {
  const message = readWebviewConsoleMessage(event)
  const prefix = [BrowserPageZoomInputConsolePrefix, BrowserPageZoomWheelConsolePrefix].find((item) =>
    message.startsWith(item)
  )

  if (!prefix) {
    return null
  }

  try {
    const payload = JSON.parse(message.slice(prefix.length))
    return payload?.action === 'in' || payload?.action === 'out' || payload?.action === 'reset'
      ? payload.action
      : null
  } catch (error) {
    log.debug('解析浏览器缩放输入消息失败', { error: String(error) })
    return null
  }
}

function hasBrowserPageZoomModifier(event: KeyboardEvent | WheelEvent): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey
}

function isBrowserPageZoomTypingTarget(target: Nullable<EventTarget>): boolean {
  return target instanceof HTMLElement && !!target.closest('input, textarea, [contenteditable="true"]')
}

function readBrowserPageZoomKeyAction(
  event: KeyboardEvent
): Nullable<BrowserPageZoomOptions['action']> {
  if (!hasBrowserPageZoomModifier(event) || isBrowserPageZoomTypingTarget(event.target)) {
    return null
  }

  const key = event.key
  const code = event.code
  if (key === '+' || key === '=' || code === 'Equal' || code === 'NumpadAdd') {
    return 'in'
  }
  if (key === '-' || key === '_' || code === 'Minus' || code === 'NumpadSubtract') {
    return 'out'
  }
  if (key === '0' || code === 'Digit0' || code === 'Numpad0') {
    return 'reset'
  }

  return null
}

function normalizeBrowserPageZoomWheelDelta(event: WheelEvent): number {
  const scale = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? window.innerHeight || 800 : 1

  return event.deltaY * scale
}

function normalizeBrowserElementSelectionBase(
  value: any
): Nullable<BrowserElementSelectionBase> {
  if (!isPlainObject(value)) {
    return null
  }

  const rect = isPlainObject(value.rect) ? value.rect : null
  if (!rect) {
    return null
  }

  const target = isPlainObject(value.target)
    ? {
        css: isString(value.target.css) ? value.target.css : null,
        role: isString(value.target.role) ? value.target.role : null,
        text: isString(value.target.text) ? value.target.text : null,
        name: isString(value.target.name) ? value.target.name : null,
        attributes: readPickerStringMap(value.target.attributes),
      }
    : null

  return {
    id: readPickerString(value.id, `browser-element-${Date.now()}`),
    url: readPickerString(value.url),
    title: readPickerString(value.title),
    label: readPickerString(value.label, readPickerString(value.tagName, 'element')),
    tagName: readPickerString(value.tagName, 'element'),
    role: isString(value.role) ? value.role : null,
    text: readPickerString(value.text),
    selector: isString(value.selector) ? value.selector : null,
    attributes: readPickerStringMap(value.attributes),
    rect: {
      x: readPickerNumber(rect.x),
      y: readPickerNumber(rect.y),
      width: readPickerNumber(rect.width),
      height: readPickerNumber(rect.height),
      centerX: readPickerNumber(rect.centerX),
      centerY: readPickerNumber(rect.centerY),
    },
    viewportWidth: readPickerNumber(value.viewportWidth, 1),
    viewportHeight: readPickerNumber(value.viewportHeight, 1),
    target,
    capturedAt: readPickerNumber(value.capturedAt, Date.now()),
  }
}

function normalizeBrowserElementSelectionStep(
  value: any,
  index: number
): Nullable<BrowserElementSelectionStep> {
  const normalized = normalizeBrowserElementSelectionBase(value)

  if (!normalized || !isPlainObject(value)) {
    return null
  }

  return {
    ...normalized,
    action: value.action === 'click' ? 'click' : 'select',
    sequence: readPickerNumber(value.sequence, index + 1),
  }
}

function normalizeBrowserElementSelection(value: any): Nullable<BrowserElementSelection> {
  if (!isPlainObject(value)) {
    return null
  }

  const selection = isPlainObject(value.selection) ? value.selection : value
  const normalized = normalizeBrowserElementSelectionBase(selection)
  if (!normalized) {
    return null
  }

  const interactionSteps = isArray(selection.interactionSteps)
    ? selection.interactionSteps
        .map((step, index) => normalizeBrowserElementSelectionStep(step, index))
        .filter((step): step is BrowserElementSelectionStep => !!step)
    : []

  return {
    ...normalized,
    interactionSteps: optionalWhen(!interactionSteps.isEmpty, interactionSteps),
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
  pickElement: (options?: BrowserElementPickOptions) => Promise<Nullable<BrowserElementSelection>>
  stopPickingElement: () => Promise<Nullable<BrowserElementSelection>>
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
  const lastPageZoomInputAtRef = useRef(0)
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
            url: optionalWhen((action === 'goto'), nextUrl),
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
    const width = optionalWhenLazy(rect, () => Math.round(rect!.width))
    const height = optionalWhenLazy(rect, () => Math.round(rect!.height))

    try {
      setIsCapturing(true)
      const screenshot = Result.unwrap(
        await rendererIpc.browser.captureBrowserPageScreenshot(targetSessionId, buildBrowserScreenshotOptions({
          width,
          height,
        }))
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

  const pickElement = useMemoizedFn(
    async (options: BrowserElementPickOptions = {}): Promise<Nullable<BrowserElementSelection>> => {
      if (!browserContext || isPickingElementRef.current) {
        return null
      }

      const targetSessionId = sessionId
      const webview = webviewRef.current
      if (!webview?.executeJavaScript) {
        return null
      }

      const handleConsoleMessage = (event: Event): void => {
        const message = readWebviewConsoleMessage(event)
        if (!message.startsWith(BrowserElementPickerConsolePrefix)) {
          return
        }

        try {
          const payload = JSON.parse(message.slice(BrowserElementPickerConsolePrefix.length))
          const selection = normalizeBrowserElementSelection(payload)
          if (selection) {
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

        if (sessionIdRef.current !== targetSessionId) {
          return null
        }

        if (isPlainObject(result) && isTrue(result.cancelled)) {
          return null
        }

        const selection = normalizeBrowserElementSelection(result)
        if (!selection) {
          return null
        }

        options.onSelection?.(selection)
        return selection
      } catch (error) {
        log.debug('浏览器元素选择器执行失败', { error: String(error) })
        return null
      } finally {
        webview.removeEventListener('console-message', handleConsoleMessage)
        setIsPickingElement(false)
        if (sessionIdRef.current === targetSessionId) {
          attachment.requestAttachBrowserPage()
        }
      }
    }
  )

  const stopPickingElement = useMemoizedFn(
    async (): Promise<Nullable<BrowserElementSelection>> => {
      if (!isPickingElementRef.current) {
        return null
      }

      const webview = webviewRef.current
      if (!webview?.executeJavaScript) {
        return null
      }

      try {
        const result = await Promise.resolve(
          webview.executeJavaScript(
            "(() => { const finish = window.__velarosElementPickerFinish; return typeof finish === 'function' ? finish('manual') : null; })()",
            true
          )
        )

        return normalizeBrowserElementSelection(result)
      } catch (error) {
        log.debug('读取浏览器元素选择器最终状态失败', { error: String(error) })
        return null
      }
    }
  )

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

  const requestPageZoomFromInput = useMemoizedFn(
    (action: BrowserPageZoomOptions['action']): void => {
      const now = performance.now()
      if (now - lastPageZoomInputAtRef.current < BrowserPageZoomInputDedupeMs) {
        return
      }

      lastPageZoomInputAtRef.current = now
      void setPageZoom({ action })
    }
  )

  const injectPageZoomInputBridge = useMemoizedFn(async (): Promise<void> => {
    if (!browserContext) {
      return
    }

    const webview = webviewRef.current
    if (!webview?.executeJavaScript) {
      return
    }

    try {
      await Promise.resolve(webview.executeJavaScript(buildBrowserPageZoomInputBridgeScript(), true))
    } catch (error) {
      Log.tag('useBrowserPageStageActions').debug('注入浏览器缩放输入桥接失败', {
        error,
      })
    }
  })

  useEffect(() => {
    if (!browserContext) {
      return
    }

    const webview = webviewRef.current
    if (!webview) {
      return
    }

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

    const readHostWheelAction = (
      event: WheelEvent
    ): Nullable<BrowserPageZoomOptions['action']> => {
      if (!hasBrowserPageZoomModifier(event) || isBrowserPageZoomTypingTarget(event.target)) {
        return null
      }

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
      ) {
        return null
      }

      hostWheelDeltaBucket = 0
      hostLastWheelEmitAt = now
      return direction < 0 ? 'in' : 'out'
    }

    const handleConsoleMessage = (event: Event): void => {
      const action = readBrowserZoomInputAction(event)
      if (!action) {
        return
      }

      requestPageZoomFromInput(action)
    }
    const handleHostWheel = (event: WheelEvent): void => {
      if (!hasBrowserPageZoomModifier(event) || isBrowserPageZoomTypingTarget(event.target)) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      const action = readHostWheelAction(event)
      if (!action) {
        return
      }

      requestPageZoomFromInput(action)
    }
    const handleHostKeyDown = (event: KeyboardEvent): void => {
      const action = readBrowserPageZoomKeyAction(event)
      if (!action) {
        return
      }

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
    webview.addEventListener('did-attach', handleInject)
    webview.addEventListener('did-finish-load', handleInject)
    webview.addEventListener('did-stop-loading', handleInject)
    webview.addEventListener('did-navigate', handleInject)
    webview.addEventListener('did-navigate-in-page', handleInject)
    void injectPageZoomInputBridge()

    return () => {
      hostWheelGestureTimer?.cancel()
      webview.removeEventListener('console-message', handleConsoleMessage)
      webview.removeEventListener('wheel', handleHostWheel, true)
      webview.removeEventListener('keydown', handleHostKeyDown, true)
      webview.removeEventListener('dom-ready', handleInject)
      webview.removeEventListener('did-attach', handleInject)
      webview.removeEventListener('did-finish-load', handleInject)
      webview.removeEventListener('did-stop-loading', handleInject)
      webview.removeEventListener('did-navigate', handleInject)
      webview.removeEventListener('did-navigate-in-page', handleInject)
    }
  }, [browserContext, injectPageZoomInputBridge, requestPageZoomFromInput, webviewRef])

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
    stopPickingElement,
    setPageZoom,
    dismissZoomOverlay,
    exitBrowser,
  }
}

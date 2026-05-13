const DEFAULT_SCROLL_INTO_VIEW_OPTIONS: ScrollIntoViewOptions = {
  block: 'start',
  behavior: 'smooth',
}

type ScrollIntoViewTarget =
  | LooseOptional<Element>
  | (() => LooseOptional<Element>)

function resolveScrollTarget(target: ScrollIntoViewTarget): LooseOptional<Element> {
  return typeof target === 'function' ? target() : target
}

/** Schedule `scrollIntoView` on the next animation frame (SSR-safe). */
export function requestScrollIntoView(
  target: ScrollIntoViewTarget,
  options?: ScrollIntoViewOptions,
): void {
  if (typeof window === 'undefined') {
    return
  }

  const merged: ScrollIntoViewOptions = {
    ...DEFAULT_SCROLL_INTO_VIEW_OPTIONS,
    ...options,
  }

  window.requestAnimationFrame(() => {
    resolveScrollTarget(target)?.scrollIntoView(merged)
  })
}

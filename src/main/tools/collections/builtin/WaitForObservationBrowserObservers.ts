import { AppError } from '@velaros/core/error'

import type { ToolContext } from '../../ToolTypes'

import type { Observer, WaitTarget } from './WaitForObservation'
import { buildTextExcerpt } from './WaitForObservationUtils'

export function createBrowserPageObserver(
  target: Extract<WaitTarget, { kind: 'browser_page' }>,
  ctx: ToolContext
): Observer {
  if (!ctx.browser.isActive()) {
    throw new AppError('VALIDATION', 'Browser page wait requires an active browser session.')
  }

  let baselineUrl = toNullable(target.previousUrl)

  return async () => {
    if (target.expected === 'text_visible') {
      if (!target.text) {
        throw new AppError('VALIDATION', 'browser_page text_visible requires target.text.')
      }

      const inspection = await ctx.browser.inspectPage({ waitForNetworkIdle: true })
      const matched = inspection.text.includes(target.text)
      return {
        kind: 'browser_page',
        matched,
        summary: matched
          ? `Browser page text is visible: "${target.text}".`
          : `Browser page text is not visible yet: "${target.text}".`,
        evidence: {
          url: inspection.url,
          title: inspection.title,
          textExcerpt: buildTextExcerpt(inspection.text, target.text),
          textTruncated: inspection.textTruncated,
        },
      }
    }

    const pageState = await ctx.browser.getPageState()
    if (target.expected === 'url_changed') {
      baselineUrl = baselineUrl ?? pageState.url
      const matched = pageState.url !== baselineUrl
      return {
        kind: 'browser_page',
        matched,
        summary: matched
          ? `Browser page URL changed to ${pageState.url}.`
          : `Browser page URL is still ${pageState.url}.`,
        evidence: {
          url: pageState.url,
          baselineUrl,
          title: pageState.title,
          loadState: pageState.loadState,
          lastNavigationError: toNullable(pageState.lastNavigationError),
        },
      }
    }

    const matched = pageState.loadState === 'loaded'
    return {
      kind: 'browser_page',
      matched,
      summary: matched
        ? `Browser page loaded: ${pageState.title || pageState.url}.`
        : `Browser page load state is ${pageState.loadState}.`,
      evidence: {
        url: pageState.url,
        title: pageState.title,
        loadState: pageState.loadState,
        lastNavigationError: toNullable(pageState.lastNavigationError),
      },
    }
  }
}

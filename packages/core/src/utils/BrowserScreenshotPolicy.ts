import type {
  BrowserCaptureScreenshotOptions,
  BrowserDomStabilityOptions,
  BrowserScreenshotModelImageOptions,
} from '../types'
import { isFalse } from '../typeGuards'

export const BrowserScreenshotDefaultNetworkIdleMs = 700

export const BrowserScreenshotDefaultDomStable: Required<BrowserDomStabilityOptions> = {
  stableFrames: 5,
  sampleIntervalMs: 80,
  maxWaitMs: 2500,
}

export const BrowserScreenshotDefaultModelImage: Required<BrowserScreenshotModelImageOptions> = {
  maxWidth: 1280,
  maxHeight: 900,
  quality: 72,
  highlightViewport: true,
}

export interface BrowserScreenshotPolicyOptions extends BrowserCaptureScreenshotOptions {
  /**
   * Model-facing screenshots always include a compressed marked image for provider input.
   * The saved artifact path remains the clean original screenshot.
   */
  modelFacing?: boolean
}

export interface BrowserScreenshotPolicyDefaults {
  compareWithPrevious?: boolean
  fullPage?: BrowserCaptureScreenshotOptions['fullPage']
  includeModelImage?: BrowserCaptureScreenshotOptions['includeModelImage']
  modelFacing?: boolean
  path?: string
  waitForDomStable?: BrowserCaptureScreenshotOptions['waitForDomStable']
  waitForNetworkIdle?: BrowserCaptureScreenshotOptions['waitForNetworkIdle']
}

function mergeModelImageOptions(
  input: BrowserCaptureScreenshotOptions['includeModelImage'],
  modelFacing: boolean
): BrowserCaptureScreenshotOptions['includeModelImage'] {
  if (input === false) {
    return modelFacing ? BrowserScreenshotDefaultModelImage : false
  }

  if (!input) {
    return optionalWhen(modelFacing, BrowserScreenshotDefaultModelImage)
  }

  if (input === true) {
    return BrowserScreenshotDefaultModelImage
  }

  return {
    ...BrowserScreenshotDefaultModelImage,
    ...input,
    highlightViewport: modelFacing ? true : !isFalse(input.highlightViewport),
  }
}

export function buildBrowserScreenshotOptions(
  input: BrowserScreenshotPolicyOptions = {},
  defaults: BrowserScreenshotPolicyDefaults = {}
): BrowserCaptureScreenshotOptions {
  const modelFacing = !!(input.modelFacing ?? defaults.modelFacing)
  const captureInput = { ...input } as BrowserCaptureScreenshotOptions
  delete (captureInput as BrowserScreenshotPolicyOptions).modelFacing
  const includeModelImage = mergeModelImageOptions(
    input.includeModelImage ?? defaults.includeModelImage,
    modelFacing
  )

  return {
    ...captureInput,
    path: input.path ?? defaults.path,
    waitForNetworkIdle:
      input.waitForNetworkIdle ??
      defaults.waitForNetworkIdle ??
      BrowserScreenshotDefaultNetworkIdleMs,
    waitForDomStable:
      input.waitForDomStable ?? defaults.waitForDomStable ?? BrowserScreenshotDefaultDomStable,
    fullPage: input.fullPage ?? defaults.fullPage ?? true,
    compareWithPrevious: input.compareWithPrevious ?? defaults.compareWithPrevious ?? modelFacing,
    includeModelImage,
  }
}

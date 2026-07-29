import type { BrowserViewportOptions } from '@velaros-ai/browser/core/contracts'

export interface BrowserViewportResolutionPreset extends BrowserViewportOptions {
  id: string
  label: string
  nameKey:
    | 'browser.viewportPresetDesktopFhd'
    | 'browser.viewportPresetMacBook14'
    | 'browser.viewportPresetLaptop1440'
    | 'browser.viewportPresetLaptop1366'
    | 'browser.viewportPresetIPadAir'
    | 'browser.viewportPresetIPadPro11'
    | 'browser.viewportPresetIPhoneProMax'
    | 'browser.viewportPresetIPhoneStandard'
    | 'browser.viewportPresetPixel7'
    | 'browser.viewportPresetGalaxyS20'
}

export const BrowserViewportResolutionPresets: BrowserViewportResolutionPreset[] = [
  {
    id: 'desktop-fhd',
    nameKey: 'browser.viewportPresetDesktopFhd',
    label: '1920 × 1080',
    width: 1920,
    height: 1080,
  },
  {
    id: 'macbook-14',
    nameKey: 'browser.viewportPresetMacBook14',
    label: '1512 × 982',
    width: 1512,
    height: 982,
  },
  {
    id: 'laptop-1440',
    nameKey: 'browser.viewportPresetLaptop1440',
    label: '1440 × 900',
    width: 1440,
    height: 900,
  },
  {
    id: 'laptop-1366',
    nameKey: 'browser.viewportPresetLaptop1366',
    label: '1366 × 768',
    width: 1366,
    height: 768,
  },
  {
    id: 'ipad-air',
    nameKey: 'browser.viewportPresetIPadAir',
    label: '820 × 1180',
    width: 820,
    height: 1180,
  },
  {
    id: 'ipad-pro-11',
    nameKey: 'browser.viewportPresetIPadPro11',
    label: '834 × 1194',
    width: 834,
    height: 1194,
  },
  {
    id: 'iphone-pro-max',
    nameKey: 'browser.viewportPresetIPhoneProMax',
    label: '430 × 932',
    width: 430,
    height: 932,
  },
  {
    id: 'iphone-standard',
    nameKey: 'browser.viewportPresetIPhoneStandard',
    label: '390 × 844',
    width: 390,
    height: 844,
  },
  {
    id: 'pixel-7',
    nameKey: 'browser.viewportPresetPixel7',
    label: '412 × 915',
    width: 412,
    height: 915,
  },
  {
    id: 'galaxy-s20',
    nameKey: 'browser.viewportPresetGalaxyS20',
    label: '360 × 800',
    width: 360,
    height: 800,
  },
]

export function normalizeBrowserViewportResolution(
  viewport: BrowserViewportOptions
): BrowserViewportOptions {
  return {
    width: Math.min(3840, Math.max(320, Math.round(viewport.width))),
    height: Math.min(2160, Math.max(240, Math.round(viewport.height))),
  }
}

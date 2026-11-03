import { isUndefined } from '@velaros-ai/velaros/core'
import type { BrowserViewportOptions } from '@velaros-ai/velaros/browser/contracts'

import {
  type BrowserViewportWithDeviceMode,
  readBrowserViewportMobile,
} from '@shared/browser/browserViewport'

import type { BrowserViewMode } from '../hooks/browserPageStage.shared'

/** 预设按设备分组：电脑走桌面模式，平板与手机走移动模式。 */
type BrowserViewportDevice = 'desktop' | 'tablet' | 'phone'

interface BrowserViewportResolutionPreset extends BrowserViewportOptions {
  id: string
  label: string
  device: BrowserViewportDevice
  mode: BrowserViewMode
  mobile: boolean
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
    device: 'desktop',
    nameKey: 'browser.viewportPresetDesktopFhd',
    label: '1920 × 1080',
    width: 1920,
    height: 1080,
    mode: 'desktop',
    mobile: false,
  },
  {
    id: 'macbook-14',
    device: 'desktop',
    nameKey: 'browser.viewportPresetMacBook14',
    label: '1512 × 982',
    width: 1512,
    height: 982,
    mode: 'desktop',
    mobile: false,
  },
  {
    id: 'laptop-1440',
    device: 'desktop',
    nameKey: 'browser.viewportPresetLaptop1440',
    label: '1440 × 900',
    width: 1440,
    height: 900,
    mode: 'desktop',
    mobile: false,
  },
  {
    id: 'laptop-1366',
    device: 'desktop',
    nameKey: 'browser.viewportPresetLaptop1366',
    label: '1366 × 768',
    width: 1366,
    height: 768,
    mode: 'desktop',
    mobile: false,
  },
  {
    id: 'ipad-air',
    device: 'tablet',
    nameKey: 'browser.viewportPresetIPadAir',
    label: '820 × 1180',
    width: 820,
    height: 1180,
    mode: 'mobile',
    mobile: true,
  },
  {
    id: 'ipad-pro-11',
    device: 'tablet',
    nameKey: 'browser.viewportPresetIPadPro11',
    label: '834 × 1194',
    width: 834,
    height: 1194,
    mode: 'mobile',
    mobile: true,
  },
  {
    id: 'iphone-pro-max',
    device: 'phone',
    nameKey: 'browser.viewportPresetIPhoneProMax',
    label: '430 × 932',
    width: 430,
    height: 932,
    mode: 'mobile',
    mobile: true,
  },
  {
    id: 'iphone-standard',
    device: 'phone',
    nameKey: 'browser.viewportPresetIPhoneStandard',
    label: '390 × 844',
    width: 390,
    height: 844,
    mode: 'mobile',
    mobile: true,
  },
  {
    id: 'pixel-7',
    device: 'phone',
    nameKey: 'browser.viewportPresetPixel7',
    label: '412 × 915',
    width: 412,
    height: 915,
    mode: 'mobile',
    mobile: true,
  },
  {
    id: 'galaxy-s20',
    device: 'phone',
    nameKey: 'browser.viewportPresetGalaxyS20',
    label: '360 × 800',
    width: 360,
    height: 800,
    mode: 'mobile',
    mobile: true,
  },
]

interface BrowserViewportResolutionPresetGroup {
  device: BrowserViewportDevice
  nameKey:
    'browser.viewportGroupDesktop' | 'browser.viewportGroupTablet' | 'browser.viewportGroupPhone'
  presets: BrowserViewportResolutionPreset[]
}

const BrowserViewportDeviceNameKeys: Record<
  BrowserViewportDevice,
  BrowserViewportResolutionPresetGroup['nameKey']
> = {
  desktop: 'browser.viewportGroupDesktop',
  tablet: 'browser.viewportGroupTablet',
  phone: 'browser.viewportGroupPhone',
}

/** 全部预设按电脑、平板、手机分组；不随当前模式筛掉，选哪个就切到它的模式。 */
export function groupBrowserViewportResolutionPresets(): BrowserViewportResolutionPresetGroup[] {
  return (['desktop', 'tablet', 'phone'] as const).map((device) => ({
    device,
    nameKey: BrowserViewportDeviceNameKeys[device],
    presets: BrowserViewportResolutionPresets.filter((preset) => preset.device === device),
  }))
}

export function normalizeBrowserViewportResolution(
  viewport: BrowserViewportWithDeviceMode
): BrowserViewportWithDeviceMode {
  const normalized: BrowserViewportWithDeviceMode = {
    width: Math.min(3840, Math.max(320, Math.round(viewport.width))),
    height: Math.min(2160, Math.max(240, Math.round(viewport.height))),
  }
  // 没声明设备模式的视口保持原形（缺省即桌面），不补 mobile 键。
  const mobile = readBrowserViewportMobile(viewport)
  if (!isUndefined(mobile)) normalized.mobile = mobile
  return normalized
}

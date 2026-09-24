import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import { stripCodeComments } from '@velaros-ai/arch-guard/plugin'

const ForbiddenBrowserCompositionImportPattern =
  /(?:from\s+|import\s*\()\s*['"](?:electron|@velaros\/ipc|@\/|@components\/|@features\/|@hooks\/|@pages\/|@styles\/|@shared\/)/
/** 受控浏览器合成边界在当前 Platform 的实现与渲染入口（`@velaros-ai/velaros/browser/renderer`）。 */
const CompositionDistributionFiles = ['browser/impl/BrowserComposition.js', 'browser/renderer.js']

const browserCompositionBoundary = defineCheck({
  id: 'velaros/browser-composition-boundary',
  title: 'Browser Composition Boundary',
  description:
    '受控浏览器 composition 只描述 renderer-neutral 产品协议，具体 stage、Electron 与 IPC 必须留在宿主适配器。',
  verifies: [
    '@velaros-ai/velaros/browser/renderer 是否提供受控浏览器合成边界。',
    '合成边界是否反向依赖 Desktop、Electron 或 IPC。',
    'Desktop 是否在 runtime/browser 中提供唯一 renderer 适配器。',
  ],
  tags: ['velaros', 'browser', 'boundary'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Browser composition boundary')
    const distributionDir = resolve(context.rootDir, 'node_modules/@velaros-ai/velaros/dist')
    for (const relativeFile of CompositionDistributionFiles) {
      const file = resolve(distributionDir, relativeFile)
      const displayPath = `node_modules/@velaros-ai/velaros/dist/${relativeFile}`
      if (!existsSync(file)) {
        section.add(`${displayPath}: 缺少受控浏览器合成边界。`)
        continue
      }
      const lines = stripCodeComments(context.cache.readSource(file)).split('\n')
      for (const [index, line] of lines.entries()) {
        if (!ForbiddenBrowserCompositionImportPattern.test(line)) continue
        section.add(
          `${displayPath}:${index + 1}: Browser composition 不得依赖 Desktop、Electron 或 IPC。`
        )
      }
    }

    const desktopAdapterFile = resolve(
      context.rootDir,
      'src/mods/browser/renderer/runtime/browser/desktopBrowserCompositionAdapter.ts'
    )
    if (!existsSync(desktopAdapterFile)) {
      section.add(
        'src/mods/browser/renderer/runtime/browser/desktopBrowserCompositionAdapter.ts: Browser Mod 必须提供受控浏览器 renderer 适配器。'
      )
    }
  },
})

export { browserCompositionBoundary }

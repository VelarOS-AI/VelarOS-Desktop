import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import { defineCheck } from '@velaros/arch-guard/plugin'
import {
  collectFiles,
  normalizePathSeparators,
  stripCodeComments,
} from '@velaros/arch-guard/plugin'

const SourceExtensions = new Set(['.ts', '.tsx'])
const ForbiddenBrowserCompositionImportPattern =
  /(?:from\s+|import\s*\()\s*['"](?:electron|@velaros\/(?:browser-runtime|ipc)|@\/|@components\/|@features\/|@hooks\/|@pages\/|@styles\/|@shared\/)/

const browserCompositionBoundary = defineCheck({
  id: 'velaros/browser-composition-boundary',
  title: 'Browser Composition Boundary',
  description:
    '受控浏览器 composition 只描述 renderer-neutral 产品协议，具体 stage、Electron 与 IPC 必须留在宿主适配器。',
  verifies: [
    '@velaros/browser-composition 是否具有独立包边界。',
    'composition contract 是否反向依赖 Desktop、Electron、IPC 或 browser runtime。',
    'Desktop 是否在 runtime/browser 中提供唯一 renderer 适配器。',
  ],
  tags: ['velaros', 'browser', 'boundary'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Browser composition boundary')
    // browser 簇拆至 sibling 仓 VelarOS-Browser(2026-07-24 B2):composition 契约哨兵改读
    // sibling 源码(该仓暂无 arch-guard,监督权先留本仓,K2 core 哨兵同判)。
    const packageDir = resolve(context.rootDir, '../VelarOS-Browser/packages/browser-composition')
    const sourceDir = resolve(packageDir, 'src')

    if (!existsSync(resolve(packageDir, 'package.json'))) {
      section.add(
        '../VelarOS-Browser/packages/browser-composition/package.json: Browser composition 必须具有独立包边界(sibling 仓缺席)。'
      )
      return
    }

    if (!existsSync(resolve(sourceDir, 'BrowserCompositionProvider.tsx'))) {
      section.add(
        '../VelarOS-Browser/packages/browser-composition/src/BrowserCompositionProvider.tsx: 缺少受控浏览器 composition contract。'
      )
    }

    if (existsSync(sourceDir)) {
      for (const file of collectFiles(sourceDir, SourceExtensions)) {
        const source = stripCodeComments(context.cache.readSource(file))
        const lines = source.split('\n')
        const relativeFile = normalizePathSeparators(relative(context.rootDir, file))

        for (const [index, line] of lines.entries()) {
          if (!ForbiddenBrowserCompositionImportPattern.test(line)) continue
          section.add(
            `${relativeFile}:${index + 1}: Browser composition 不得依赖 Desktop、Electron、IPC 或具体 browser runtime。`
          )
        }
      }
    }

    const desktopAdapterFile = resolve(
      context.rootDir,
      'apps/desktop/src/renderer/src/runtime/browser/desktopBrowserCompositionAdapter.ts'
    )
    if (!existsSync(desktopAdapterFile)) {
      section.add(
        'apps/desktop/src/renderer/src/runtime/browser/desktopBrowserCompositionAdapter.ts: Desktop 必须提供受控浏览器 renderer 适配器。'
      )
    }
  },
})

export { browserCompositionBoundary }

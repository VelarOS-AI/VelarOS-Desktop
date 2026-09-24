// 用途：组装「点对点分发包」——本体 + 安装 Skill，发给别人后由对方的 AI（如 Claude Code）读
//       INSTALL.md 完成安装。
//
// 前置：先跑过 `bun run scripts:run package:mac`（产出 artifacts/desktop/mac-<arch>/VelarOS Desktop.app）。
//       本脚本只做「组装」，不重新构建。
//
// 产物：artifacts/desktop/bundle/
//   ├── VelarOS Desktop.app
//   └── INSTALL.md
import { access, cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const APP_NAME = 'VelarOS Desktop.app'

const bundleDir = resolveGeneratedPath(repoRoot, 'desktopRelease', 'bundle')

async function exists(path) {
  return access(path)
    .then(() => true)
    .catch(() => false)
}

// 找到已构建的 .app（artifacts/desktop/mac-arm64 或 mac-x64 等）。
async function findBuiltApp() {
  const releaseDir = resolveGeneratedPath(repoRoot, 'desktopRelease')
  const entries = await readdir(releaseDir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('mac')) continue
    const appPath = join(releaseDir, entry.name, APP_NAME)
    if (await exists(appPath)) return appPath
  }
  return null
}

function renderInstallSkill() {
  return `---
name: install-velaros
description: 在 macOS 上安装 VelarOS 桌面版。当用户提供 VelarOS 发行包文件夹并要求安装时使用。
---

# 安装 VelarOS

这个发行包包含 Developer ID 签名并经 Apple 公证的应用本体。按下面步骤在 **macOS（Apple 芯片）** 上安装。所有命令在终端执行；\`<发行包>\` 指本文件所在的这个文件夹的绝对路径。

## 1. 安装本体

\`\`\`bash
mv "<发行包>/${APP_NAME}" /Applications/
\`\`\`

> 应用本体已签名并公证，正常情况下可直接打开，不需要绕过 Gatekeeper。

## 2. 验证

打开 \`/Applications/${APP_NAME}\`，能正常启动即安装完成。应用若被 Gatekeeper 拒绝，应停止分发并重新检查签名与公证状态。
`
}

async function main() {
  const appPath = await findBuiltApp()
  if (!appPath) {
    console.error(
      '✗ 找不到已构建的 VelarOS Desktop.app（artifacts/desktop/mac-*/）。请先 `bun run scripts:run package:mac`。'
    )
    process.exit(1)
  }

  await rm(bundleDir, { recursive: true, force: true })
  await mkdir(bundleDir, { recursive: true })

  // verbatimSymlinks:保住 .app 内的相对符号链接(Electron/Chromium 的 framework 结构靠它),
  // 默认值会解析成构建机的绝对路径,拷出去就是一包死链。
  await cp(appPath, join(bundleDir, APP_NAME), { recursive: true, verbatimSymlinks: true })
  await writeFile(join(bundleDir, 'INSTALL.md'), renderInstallSkill())

  console.log('✓ 分发包已组装：artifacts/desktop/bundle/')
  console.log(`  本体：${APP_NAME}`)
  console.log('  安装说明：INSTALL.md')
}

await main()

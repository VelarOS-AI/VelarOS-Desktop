// 用途：组装「点对点分发包」——本体 + 三个资源插件文件夹 + .velaros provider 脚本 + 安装 Skill，
//       发给别人后由对方的 AI（如 Claude Code）读 INSTALL.md 完成侧载安装（不做校验）。
//
// 前置：先跑过 `bun run scripts:run package:mac`（产出 release/mac-<arch>/VelarOS.app）以及 `bun run build`
//       （填好 out/resources/<tool>）。本脚本只做「组装」，不重新构建。
//
// 产物：release/bundle/
//   ├── VelarOS.app
//   ├── plugins/{codegraph,markitdown,cloakbrowser}/   ← 侧载进用户数据目录 plugin-resources
//   ├── .velaros/{dev.json,provider-scripts/*.js}  ← 侧载进 ~/.velaros
//   └── INSTALL.md
import { access, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const APP_NAME = 'VelarOS.app'
// 与 Bootstrap.ts 的 APP_DISPLAY_NAME 一致；决定 Application Support 下的目录名。
const APP_DISPLAY_NAME = 'VelarOS Desktop'
// 三个资源插件都改为侧载，本体不内置（与 electron-builder.yml 的 extraResources 排除一致）。
const SIDELOAD_PLUGINS = ['codegraph', 'markitdown', 'cloakbrowser']

const bundleDir = join(repoRoot, 'release', 'bundle')

async function exists(path) {
  return access(path)
    .then(() => true)
    .catch(() => false)
}

// 找到已构建的 .app（release/mac-arm64 或 mac-x64 等）。
async function findBuiltApp() {
  const releaseDir = join(repoRoot, 'release')
  const entries = await readdir(releaseDir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('mac')) continue
    const appPath = join(releaseDir, entry.name, APP_NAME)
    if (await exists(appPath)) return appPath
  }
  return null
}

async function assertExists(path, hint) {
  if (!(await exists(path))) {
    console.error(`✗ 缺少：${path}`)
    console.error(`  ${hint}`)
    process.exit(1)
  }
}

function renderInstallSkill() {
  const pluginDest = `$HOME/Library/Application Support/${APP_DISPLAY_NAME}/storage/plugin-resources`
  return `---
name: install-velaros
description: 在 macOS 上安装 VelarOS 桌面版及其随包资源插件（${SIDELOAD_PLUGINS.join('/')}）与可选 provider 脚本。当用户提供 VelarOS 发行包文件夹并要求安装时使用。
---

# 安装 VelarOS（离线侧载）

这个发行包包含 Developer ID 签名并经 Apple 公证的应用本体，以及随包资源插件。按下面步骤在 **macOS（Apple 芯片）** 上安装。所有命令在终端执行；\`<发行包>\` 指本文件所在的这个文件夹的绝对路径。

## 1. 安装本体

\`\`\`bash
mv "<发行包>/${APP_NAME}" /Applications/
\`\`\`

> 应用本体已签名并公证，正常情况下可直接打开，不需要绕过 Gatekeeper。

## 2. 侧载资源插件（${SIDELOAD_PLUGINS.join(' / ')}）

插件二进制同样会被隔离，必须一并 \`xattr\`，否则启动失败。

\`\`\`bash
xattr -cr "<发行包>/plugins"
DEST="${pluginDest}"
mkdir -p "$DEST"
cp -R "<发行包>/plugins/"* "$DEST/"
\`\`\`

装好后应存在（示例）：
- \`$DEST/codegraph/@colbymchenry/codegraph-darwin-arm64/bin/codegraph\`
- \`$DEST/markitdown/markitdown-darwin-arm64/\`

VelarOS 的 resolver 会扫描该目录，重启后能力即点亮；缺失时对应功能自动关闭、不报错。

## 3. 侧载 provider 脚本（可选）

装到全局 \`~/.velaros\`。**若用户已有 \`~/.velaros/dev.json\`，不要覆盖**——改为把发行包配置中的条目合并进它的 \`providerScripts.scripts[]\`。

\`\`\`bash
mkdir -p ~/.velaros/provider-scripts
cp "<发行包>/.velaros/provider-scripts/"*.js ~/.velaros/provider-scripts/
# 无现存配置时直接放：
[ -f ~/.velaros/dev.json ] || cp "<发行包>/.velaros/dev.json" ~/.velaros/dev.json
\`\`\`

## 4. 验证

1. 打开 \`/Applications/${APP_NAME}\`，能正常启动 = 本体 OK。
2. 应用内插件面板中 ${SIDELOAD_PLUGINS.join(' / ')} 显示为已安装（非 \`missing\`）。
3. 若装了 provider 脚本：模型设置里出现该脚本 manifest 声明的 provider。

如资源插件加载失败，确认第 2 步的 \`xattr -cr\` 已对 plugins 执行；应用本体若被 Gatekeeper 拒绝，应停止分发并重新检查签名与公证状态。
`
}

async function main() {
  const appPath = await findBuiltApp()
  if (!appPath) {
    console.error(
      '✗ 找不到已构建的 VelarOS.app（release/mac-*/）。请先 `bun run scripts:run package:mac`。'
    )
    process.exit(1)
  }

  const devExample = join(repoRoot, 'scripts', 'provider-scripts', 'dev.example.json')
  await assertExists(devExample, '缺少 provider script 注入配置示例。')
  const devConfig = JSON.parse(await readFile(devExample, 'utf8'))
  const providerScriptEntries = devConfig?.providerScripts?.scripts ?? []
  if (!Array.isArray(providerScriptEntries) || providerScriptEntries.length === 0) {
    console.error('✗ provider script 注入配置未声明任何脚本。')
    process.exit(1)
  }
  const providerScripts = providerScriptEntries.map((entry) => ({
    name: basename(String(typeof entry === 'string' ? entry : entry?.path || '')),
    source: join(
      repoRoot,
      'scripts',
      'provider-scripts',
      basename(String(typeof entry === 'string' ? entry : entry?.path || ''))
    ),
  }))
  for (const script of providerScripts) {
    if (!script.name) {
      console.error('✗ provider script 注入配置包含无效条目。')
      process.exit(1)
    }
    await assertExists(script.source, `缺少 provider script：${script.name}`)
  }
  for (const tool of SIDELOAD_PLUGINS) {
    await assertExists(
      join(repoRoot, 'out', 'resources', tool),
      `缺少 out/resources/${tool}，请先 \`bun run build\`。`
    )
  }

  await rm(bundleDir, { recursive: true, force: true })
  await mkdir(bundleDir, { recursive: true })

  // 本体
  await cp(appPath, join(bundleDir, APP_NAME), { recursive: true })

  // 插件
  const pluginsDir = join(bundleDir, 'plugins')
  await mkdir(pluginsDir, { recursive: true })
  for (const tool of SIDELOAD_PLUGINS) {
    await cp(join(repoRoot, 'out', 'resources', tool), join(pluginsDir, tool), { recursive: true })
  }

  // .velaros provider 脚本
  const velarosDir = join(bundleDir, '.velaros', 'provider-scripts')
  await mkdir(velarosDir, { recursive: true })
  for (const script of providerScripts) {
    await cp(script.source, join(velarosDir, script.name))
  }
  await cp(devExample, join(bundleDir, '.velaros', 'dev.json'))

  // 安装 Skill
  await writeFile(join(bundleDir, 'INSTALL.md'), renderInstallSkill())

  console.log('✓ 分发包已组装：release/bundle/')
  console.log(`  本体：${APP_NAME}`)
  console.log(`  插件：${SIDELOAD_PLUGINS.join(', ')}`)
  console.log(`  .velaros：dev.json + ${providerScripts.length} 个 provider script`)
  console.log('  安装说明：INSTALL.md')
}

await main()

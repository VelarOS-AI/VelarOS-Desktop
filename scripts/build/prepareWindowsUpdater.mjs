// 用途：为 Windows 程序目录打包独立更新进程和文件归属清单。
import { fileURLToPath } from 'node:url'
import { copyFile, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppUpdatePublishConfiguration } from 'app-builder-lib/out/publish/PublishManager.js'
import { build } from 'esbuild'
import yaml from 'js-yaml'

export default async function prepareWindowsUpdater(context, { core, embedded = false }) {
  if (context.electronPlatformName !== 'win32') return
  await build({
    entryPoints: [join(context.packager.projectDir, 'resources/installation/manageData.mjs')],
    outfile: join(context.appOutDir, 'resources/manage-data.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    minify: true,
  })
  await copyFile(
    fileURLToPath(import.meta.resolve('@velaros-ai/host-runtime/desktop/windows-maintenance.ps1')),
    join(context.appOutDir, 'resources/windows-maintenance.ps1')
  )
  await build({
    entryPoints: [
      fileURLToPath(import.meta.resolve('@velaros-ai/host-runtime/desktop/windows-update.cjs')),
    ],
    outfile: join(context.appOutDir, 'resources/windows-update.cjs'),
    external: ['original-fs'],
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    minify: true,
  })
  const manifestName = 'windows-update-manifest.json'
  const files = await readdir(context.appOutDir, { withFileTypes: true })
  const executable = `${context.packager.appInfo.productName}.exe`
  if (!files.some((file) => file.isFile() && file.name === executable))
    throw new Error(`Windows 安装目录缺少产品主程序：${executable}`)
  const entries = [...new Set([...files.map((file) => file.name), manifestName])].sort()
  if (entries.some((name) => name.toLowerCase() === 'data'))
    throw new Error('Windows package output must not contain the installation data directory.')
  let reuse
  if (core) {
    const resources = context.packager.getResourcesDir(context.appOutDir)
    if (!embedded)
      reuse = JSON.parse(await readFile(join(resources, 'runtime-seed.json'), 'utf8')).node
    // 纯 ZIP 目标不会收到 NSIS 的 app-update.yml；后续下载仍要读同一个原生缓存配置。
    const updateConfig = await getAppUpdatePublishConfiguration(
      context.packager,
      null,
      context.arch,
      false
    )
    if (!updateConfig?.updaterCacheDirName) throw new Error('共享 Windows 核心包缺少原生更新配置')
    await writeFile(join(resources, 'app-update.yml'), yaml.dump(updateConfig))
  }
  await writeFile(
    join(context.appOutDir, manifestName),
    JSON.stringify({
      schema: 2,
      appId: context.packager.appInfo.id,
      version: context.packager.appInfo.version,
      executable,
      entries,
      ...(reuse && { reuseNodeSha256: reuse.sourceSha256 }),
    })
  )
}

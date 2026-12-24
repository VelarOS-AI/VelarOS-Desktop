import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  nativeTarget,
  officialPlugin,
  pluginIds,
  writePluginMetadata,
} from '../../../../scripts/build/officialPlugins.mjs'
import { buildPluginArtifact } from '../../../../scripts/build/packagePluginArtifacts.mjs'

/** 和 Pro 介质相同的查询与安装路径；可指定现成归档，单测不会访问发行服务。 */
export async function officialArchiveCatalog(repository, directory, ids) {
  const catalog = join(directory, 'features', 'plugins')
  const archives = join(directory, 'features', 'plugin-archives')
  await mkdir(archives, { recursive: true })
  const plugins = {}
  for (const id of pluginIds) {
    const plugin = await officialPlugin(repository, id)
    await writePluginMetadata(join(catalog, id), plugin.manifest)
    if (!ids.includes(id)) continue
    const name = `${id}-${nativeTarget}-${plugin.manifest.version}.tar.gz`
    if (process.env.VELAROS_TEST_OFFICIAL_ARCHIVES) {
      await copyFile(join(process.env.VELAROS_TEST_OFFICIAL_ARCHIVES, name), join(archives, name))
    }
    const archive = await buildPluginArtifact(repository, archives, plugin)
    plugins[id] = { version: plugin.manifest.version, platforms: { [nativeTarget]: archive } }
  }
  await writeFile(join(archives, `manifest-${nativeTarget}.json`), JSON.stringify({ plugins }))
  return catalog
}

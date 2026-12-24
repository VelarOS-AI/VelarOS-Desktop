// 用途：从已安装的生产依赖图识别 Office 独占包，并检查主应用归档的排除结果。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { archivedOfficeFile, installedPackage } from './externalEsmArchive.mjs'

export const officeEngines = [
  '@xmldom/xmldom',
  'docx',
  'exceljs',
  'mammoth',
  'pdf-lib',
  'pdfjs-dist',
]
export function officeDependencyGraph(repository) {
  const capabilities = '@velaros-ai/capabilities'
  const app = JSON.parse(readFileSync(join(repository, 'package.json'), 'utf8'))
  const capabilitiesPackage = installedPackage(capabilities, repository)
  function reachable(roots, from, host) {
    const seen = new Set(),
      names = new Set()
    function visit(name, parent) {
      if (name === 'electron') return
      const item = installedPackage(name, parent, true)
      if (!item || seen.has(item.root)) return
      seen.add(item.root)
      names.add(name)
      const pkg = item.manifest
      for (const child of new Set(
        Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies })
      )) {
        if (host && name === capabilities && officeEngines.includes(child)) continue
        visit(child, item.root)
      }
    }
    for (const name of roots) visit(name, from)
    return names
  }
  const host = reachable(Object.keys(app.dependencies), repository, true)
  const office = reachable(officeEngines, capabilitiesPackage.root, false)
  return { host, exclusive: [...office].filter((name) => !host.has(name)).sort() }
}

export function assertNoOfficeExecutionInAsar(repository, entries) {
  const exclusive = new Set(officeDependencyGraph(repository).exclusive)
  for (const file of entries) {
    const location = file.match(/^.*\/node_modules\/((?:@[^/]+\/)?[^/]+)(?:\/(.*))?$/u)
    if (!location) continue
    const [, name, path = ''] = location
    if (exclusive.has(name) || (name === '@velaros-ai/capabilities' && archivedOfficeFile(path)))
      throw new Error(`Office 执行资源进入主应用归档：${file}`)
  }
}

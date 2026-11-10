// 用途：从每个工作区的真实 ESM 解析上下文观察已安装 SDK 的入口与版本。
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const publicEntries = {
  '@velaros-ai/velaros': '@velaros-ai/velaros/core',
  '@velaros-ai/capabilities': '@velaros-ai/capabilities/features',
  '@velaros-ai/ui': '@velaros-ai/ui/conversation',
}
const inspectModule = `
import assert from 'node:assert/strict';
import { readFileSync, realpathSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const rows = [];
for (const { name, spec, entry } of JSON.parse(process.argv[1])) {
  assert.ok(entry, 'Public SDK entry must be registered: ' + name);
  const entryUrl = import.meta.resolve(entry);
  let directory = dirname(fileURLToPath(entryUrl));
  let manifestPath;
  for (;;) {
    const candidate = join(directory, 'package.json');
    if (existsSync(candidate) && JSON.parse(readFileSync(candidate, 'utf8')).name === name) {
      manifestPath = realpathSync(candidate);
      break;
    }
    const parent = dirname(directory);
    assert.notEqual(parent, directory, 'SDK manifest not found for ' + entryUrl);
    directory = parent;
  }
  const { default: manifest } = await import(pathToFileURL(manifestPath).href, { with: { type: 'json' } });
  const nodeRuntimeImported = name !== '@velaros-ai/ui';
  if (nodeRuntimeImported) await import(entry);
  rows.push({ name, spec, entryUrl, manifestPath, version: manifest.version, nodeRuntimeImported });
}
process.stdout.write(JSON.stringify(rows));
`

export function inspectInstalledSdkResolution(root) {
  const packages = resolve(root, 'packages')
  const roots = [root]
  if (existsSync(packages)) {
    for (const entry of readdirSync(packages, { withFileTypes: true })) {
      const workspace = resolve(packages, entry.name)
      if (entry.isDirectory() && existsSync(resolve(workspace, 'package.json')))
        roots.push(workspace)
    }
  }
  return roots.flatMap((workspace) => {
    const manifest = JSON.parse(readFileSync(resolve(workspace, 'package.json'), 'utf8'))
    const declarations = { ...manifest.dependencies, ...manifest.devDependencies }
    const entries = Object.entries(declarations)
      .filter(([name]) => name.startsWith('@velaros-ai/'))
      .map(([name, spec]) => ({ name, spec, entry: publicEntries[name] }))
    if (!entries.length) return []
    const rows = JSON.parse(
      execFileSync(
        process.execPath,
        ['--input-type=module', '--eval', inspectModule, JSON.stringify(entries)],
        { cwd: workspace, encoding: 'utf8', windowsHide: true, timeout: 15_000 }
      )
    )
    return rows.map((row) => ({ owner: relative(root, workspace) || '.', ...row }))
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(
    `${JSON.stringify(inspectInstalledSdkResolution(resolve(process.argv[2])), null, 2)}\n`
  )
}

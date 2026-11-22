// 用途：真实平台规则注入公共边界，两个 Desktop 路径消费者保留选择、显示和相对路径事实。
import assert from 'node:assert/strict'

import { mock } from 'bun:test'

const actual = await import('@velaros-ai/velaros/core/platform')
const platform = process.argv[2]
const adapter = actual.createPlatform({ platform })
const platformExports = { ...actual, currentPlatform: adapter }
mock.module('@velaros-ai/velaros/core/platform', () => platformExports)

const {
  findWorkspaceRootForPath,
  formatWorkspacePathForDisplay,
  resolveWorkspacePath,
} = await import('../../../../../../src/renderer/src/utils/workspace/workspacePath.utils.ts')
const { resolveWorkspaceRelativePath } = await import('../../../../../../src/renderer/src/features/codeViewer/codeViewerPaths.ts')

const base = platform === 'win32' ? 'C:/Work/Project'
  : platform === 'darwin' ? '/Users/Example/Project' : '/work/Project'
const root = { path: base, active: false, exists: true }
const nested = { path: `${base}/nested`, active: false, exists: true }
const missing = { path: `${base}/nested/missing`, active: false, exists: false }
const roots = [root, nested, missing]

assert.equal(findWorkspaceRootForPath(`${base}/src/File.ts`, roots), root)
assert.equal(findWorkspaceRootForPath(`${base}/nested/File.ts`, roots), nested)
assert.equal(findWorkspaceRootForPath(`${base}/nested/missing/File.ts`, roots), nested)
assert.equal(findWorkspaceRootForPath(`${base}-neighbor/File.ts`, roots), null)
assert.equal(findWorkspaceRootForPath(`${base}/../outside/File.ts`, roots), null)
assert.equal(resolveWorkspaceRelativePath(`${base}/../outside/File.ts`, base), null)
assert.equal(findWorkspaceRootForPath(`node ${base}/src/File.ts`, roots), null)
assert.equal(findWorkspaceRootForPath('relative/File.ts', roots), null)
assert.equal(findWorkspaceRootForPath(' ', roots), null)
assert.equal(findWorkspaceRootForPath(`${base}/src/../File.ts`, roots), root)
assert.equal(resolveWorkspaceRelativePath(`${base}/src/../File.ts`, base), 'File.ts')
assert.equal(resolveWorkspaceRelativePath(base, base), '.')
assert.equal(resolveWorkspaceRelativePath(' ./src/File.ts ', base), 'src/File.ts')
assert.equal(resolveWorkspaceRelativePath(' ', base), null)
assert.equal(formatWorkspacePathForDisplay(base, roots), 'Project')
assert.equal(formatWorkspacePathForDisplay(`${base}/src/../File.ts`, roots), 'Project/File.ts')
assert.equal(formatWorkspacePathForDisplay(`${base}/nested/File.ts`, roots), 'nested/File.ts')
assert.equal(formatWorkspacePathForDisplay(`cd ${base} && node ./run.mjs`, roots), 'cd Project && node ./run.mjs')
assert.equal(resolveWorkspacePath('src/File.ts', base), `${base}/src/File.ts`)
assert.equal(resolveWorkspacePath('node ./run.mjs', base), 'node ./run.mjs')

const rootFileUrl = platform === 'win32' ? `file:///${base}` : `file://${base}`
const linkedFile = resolveWorkspacePath(`${rootFileUrl}/%E6%8A%A5%E5%91%8A%20%2520.txt`, base)
assert.equal(linkedFile, `${base}/报告 %20.txt`)
assert.equal(resolveWorkspacePath(linkedFile, base), linkedFile)
assert.equal(findWorkspaceRootForPath(linkedFile, roots), root)
assert.equal(resolveWorkspacePath('file://server/share/report.txt', base), 'file://server/share/report.txt')

const literalEllipsis = `${base}/.../reports/File.ts`
const otherReport = `${base}/out/reports/File.ts`
assert.equal(resolveWorkspacePath(literalEllipsis, base, [otherReport, literalEllipsis]), literalEllipsis)
assert.equal(resolveWorkspacePath(`${base}/.../Project/File.ts`, base), `${base}/.../Project/File.ts`)
assert.equal(resolveWorkspacePath('folder.../File.ts', base, [otherReport]), `${base}/folder.../File.ts`)
assert.equal(resolveWorkspacePath('.../reports/File.ts', base, [otherReport]), otherReport)
assert.equal(resolveWorkspacePath('…/reports/File.ts', base, [otherReport]), otherReport)
assert.equal(resolveWorkspacePath('File.ts', base, [otherReport, literalEllipsis]), `${base}/File.ts`)

const differentCase = `${base.toLowerCase()}/Src/File.ts`
if (platform === 'linux') {
  assert.equal(findWorkspaceRootForPath(differentCase, roots), null)
  assert.equal(resolveWorkspaceRelativePath(differentCase, base), null)
} else {
  assert.equal(findWorkspaceRootForPath(differentCase, roots), root)
  assert.equal(formatWorkspacePathForDisplay(differentCase, roots), 'Project/Src/File.ts')
  assert.equal(resolveWorkspaceRelativePath(differentCase, base), 'Src/File.ts')
}

if (platform === 'win32') {
  const drive = { path: 'C:/', active: false, exists: true }
  assert.equal(findWorkspaceRootForPath('c:/Windows/System32/hosts', [drive]), drive)
  assert.equal(formatWorkspacePathForDisplay('c:/Windows/System32/hosts', [drive]), 'C:/Windows/System32/hosts')
  assert.equal(resolveWorkspaceRelativePath('c:/Windows/System32/hosts', drive.path), 'Windows/System32/hosts')
  assert.equal(findWorkspaceRootForPath('D:/Work/Project/File.ts', roots), null)
  const share = { path: '//SERVER/Share/Project', active: false, exists: true }
  assert.equal(findWorkspaceRootForPath('//server/share/project/Src/File.ts', [share]), share)
  assert.equal(resolveWorkspaceRelativePath('//server/share/project/Src/File.ts', share.path), 'Src/File.ts')
  const nativePath = 'c:\\work\\project\\Src\\File.ts'
  assert.equal(findWorkspaceRootForPath(nativePath, roots), root)
  assert.equal(formatWorkspacePathForDisplay(nativePath, roots), 'Project/Src/File.ts')
} else {
  const filesystem = { path: '/', active: false, exists: true }
  assert.equal(findWorkspaceRootForPath('/etc/hosts', [filesystem]), filesystem)
  assert.equal(formatWorkspacePathForDisplay('/etc/hosts', [filesystem]), '/etc/hosts')
  assert.equal(formatWorkspacePathForDisplay('/', [filesystem]), '/')
  assert.equal(resolveWorkspaceRelativePath('/etc/hosts', '/'), 'etc/hosts')
}

console.info('Workspace path projections verified')

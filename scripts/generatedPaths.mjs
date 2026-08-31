// 用途：集中定义 Desktop 仓库内的本地状态、构建输出与发布制品目录，避免生成物重新散落到根目录。

import { resolve } from 'node:path'

export const GeneratedDirectories = Object.freeze({
  localData: '.velaros/data',
  workspaceState: '.velaros/workspace',
  electron: 'build/electron',
  buildCache: 'build/cache',
  sidecar: 'build/sidecar-host',
  plugins: 'artifacts/plugins',
  releaseMetadata: 'artifacts/release-metadata',
  skills: 'artifacts/skills',
  mods: 'artifacts/mods',
  desktopRelease: 'artifacts/desktop',
  releaseCandidates: 'artifacts/candidates',
})

export function resolveGeneratedPath(repositoryRoot, directory, ...segments) {
  return resolve(repositoryRoot, GeneratedDirectories[directory], ...segments)
}

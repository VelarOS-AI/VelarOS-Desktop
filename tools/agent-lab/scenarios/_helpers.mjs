// 场景公用：在场景目录下造临时项目/文件。所有产物落在 scenarioDir/workspace 便于归档追溯。
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function makeProject(scenarioDir, files) {
  const root = join(scenarioDir, 'workspace')
  await mkdir(join(root, 'src'), { recursive: true })
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path)
    await mkdir(join(full, '..'), { recursive: true })
    await writeFile(full, content)
  }
  return root
}

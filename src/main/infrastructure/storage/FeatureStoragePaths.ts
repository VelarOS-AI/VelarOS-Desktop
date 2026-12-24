import { join } from 'node:path'

/** 注册表拥有正式代次和租约。导入与发行下载各自只清理自己的暂存目录。 */
export function featureStoragePaths(dataRoot: string, joinPath = join) {
  const root = joinPath(dataRoot, 'features')
  return {
    root,
    activation: joinPath(root, 'activation.json'),
    imports: joinPath(root, 'staging', 'imports'),
    downloads: joinPath(root, 'downloads'),
    npmCache: joinPath(root, 'npm-cache'),
  }
}

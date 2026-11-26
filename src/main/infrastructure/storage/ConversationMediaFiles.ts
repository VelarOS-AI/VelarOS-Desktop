/** 生成媒体只能从自己的归档目录读取，解析链接后再核对路径。 */
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'

export async function resolveConversationMediaFile(
  root: string,
  directory: string,
  filename: string
): Promise<Nullable<string>> {
  const expected = join(await realpath(root), directory, 'media', filename)
  const actual = await realpath(expected)
  return actual === expected ? actual : null
}

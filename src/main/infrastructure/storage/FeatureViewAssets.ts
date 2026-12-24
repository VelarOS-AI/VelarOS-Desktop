import { open, realpath } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, sep } from 'node:path'

const Html = 'text/html; charset=utf-8'
const MediaTypes = new Map([
  ['.html', Html],
  ['.htm', Html],
  ['.js', 'text/javascript'],
  ['.mjs', 'text/javascript'],
  ['.css', 'text/css'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.jpg', 'image/jpeg'],
  ['.svg', 'image/svg+xml'],
  ['.woff2', 'font/woff2'],
])

/** 页面只能读取自己声明的入口与该 UI 目录中的静态资源。 */
export async function readFeatureViewAsset(
  root: string,
  pages: readonly { view: string }[],
  path: string
): Promise<Nullable<Response>> {
  if (
    path.includes('\\') ||
    path.includes(':') ||
    path.includes('\0') ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    return null
  const extension = extname(path).toLowerCase()
  const type = MediaTypes.get(extension)
  if (!type) return null
  if (
    !pages.some(
      ({ view }) =>
        view === path ||
        (type !== Html &&
          view.includes('/') &&
          path.startsWith(view.slice(0, view.lastIndexOf('/') + 1)))
    )
  )
    return null
  const base = await realpath(root)
  const file = await realpath(join(base, path))
  const resolved = relative(base, file)
  if (isAbsolute(resolved) || resolved.split(sep).join('/') !== path) return null
  const handle = await open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return null
    const bytes = await handle.readFile()
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': type,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
    })
  } finally {
    await handle.close()
  }
}

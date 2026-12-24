// 标准 Node 子进程只在本归档解析文档引擎与数据。共享的 N-API 二进制由宿主定位。
import { isBuiltin, registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'

const modules = new Map([
  ['@napi-rs/canvas', './canvas/index.js'],
  ['pdfjs-dist/package.json', './pdfjs-dist/package.json'],
  ['pdfjs-dist/legacy/build/pdf.mjs', './pdfjs-dist/legacy/build/pdf.mjs'],
])
const native = pathToFileURL(process.env.NAPI_RS_NATIVE_LIBRARY_PATH).href
const directory = new URL('./', import.meta.url).href
registerHooks({
  resolve(specifier, context, next) {
    if (isBuiltin(specifier)) return next(specifier, context)
    const target = modules.get(specifier)
    if (target) return { url: new URL(target, directory).href, shortCircuit: true }
    const result = next(specifier, context)
    if (result.url !== native && !result.url.startsWith(directory))
      throw new Error(`Office module is outside the installed runtime: ${specifier}`)
    return result
  },
})
await import('./execute.mjs')

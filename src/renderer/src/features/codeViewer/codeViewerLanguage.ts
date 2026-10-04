/**
 * 轻量语法高亮：按扩展名映射到静态打包的 CodeMirror 语言包。
 *
 * 有意不做按需语法下载（那是 workbench IDE 的能力）；未覆盖的语言退化为纯文本,
 * 查看器保持零网络、零动态导入。
 */
import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import type { Extension } from '@codemirror/state'

const JsonBaseNames = new Set(['.babelrc', '.eslintrc', '.prettierrc', 'tsconfig.json'])

function fileExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.')
  return dotIndex > 0 ? fileName.slice(dotIndex + 1).toLowerCase() : ''
}

export function isCodeViewerPythonPath(path: Nullable<string>): boolean {
  return !!path && /\.(?:py|pyi|pyw)$/iu.test(path.split(/[?#]/u)[0] ?? path)
}

export function resolveCodeViewerLanguage(path: Nullable<string>): Extension[] {
  if (!path) return []

  const fileName = (path.split(/[?#]/u)[0] ?? path).split(/[\\/]/u).pop() ?? path
  if (JsonBaseNames.has(fileName.toLowerCase())) return [json()]

  switch (fileExtension(fileName)) {
    case 'js':
    case 'mjs':
    case 'cjs':
      return [javascript()]
    case 'jsx':
      return [javascript({ jsx: true })]
    case 'ts':
    case 'mts':
    case 'cts':
      return [javascript({ typescript: true })]
    case 'tsx':
      return [javascript({ typescript: true, jsx: true })]
    case 'json':
    case 'jsonc':
    case 'json5':
      return [json()]
    case 'css':
    case 'scss':
    case 'less':
      return [css()]
    case 'html':
    case 'htm':
    case 'vue':
    case 'svelte':
      return [html()]
    case 'md':
    case 'markdown':
    case 'mdx':
      return [markdown()]
    case 'py':
    case 'pyi':
    case 'pyw':
      return [python()]
    default:
      return []
  }
}

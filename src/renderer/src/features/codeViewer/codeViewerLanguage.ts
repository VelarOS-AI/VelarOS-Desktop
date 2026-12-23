/** 文件预览按文件名选择本地语法，所有解析器共用查看器的语义配色。 */
import { cpp } from '@codemirror/lang-cpp'
import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { StreamLanguage } from '@codemirror/language'
import { csharp, java, kotlin, objectiveC, objectiveCpp } from '@codemirror/legacy-modes/mode/clike'
import { cmake } from '@codemirror/legacy-modes/mode/cmake'
import { gas } from '@codemirror/legacy-modes/mode/gas'
import { go } from '@codemirror/legacy-modes/mode/go'
import { rust } from '@codemirror/legacy-modes/mode/rust'
import { shell } from '@codemirror/legacy-modes/mode/shell'
import { standardSQL } from '@codemirror/legacy-modes/mode/sql'
import { toml } from '@codemirror/legacy-modes/mode/toml'
import { yaml } from '@codemirror/legacy-modes/mode/yaml'
import type { Extension } from '@codemirror/state'

const pythonFile = /\.(?:py|pyi|pyw)$/iu
const languages: ReadonlyArray<readonly [RegExp, Extension]> = [
  [/\.[cm]?js$/iu, javascript()],
  [/\.jsx$/iu, javascript({ jsx: true })],
  [/\.[cm]?ts$/iu, javascript({ typescript: true })],
  [/\.tsx$/iu, javascript({ typescript: true, jsx: true })],
  [/\.json[5c]?$|^\.(?:babelrc|eslintrc|prettierrc)$/iu, json()],
  [/\.(?:css|scss|less)$/iu, css()],
  [/\.(?:html?|vue|svelte)$/iu, html()],
  [/\.(?:mdx?|markdown)$/iu, markdown()],
  [pythonFile, python()],
  [/\.(?:c|h|cc|hh|cpp|hpp|cxx|hxx|ino)$/iu, cpp()],
  [/\.cs$/iu, StreamLanguage.define(csharp)],
  [/\.java$/iu, StreamLanguage.define(java)],
  [/\.kts?$/iu, StreamLanguage.define(kotlin)],
  [/\.m$/iu, StreamLanguage.define(objectiveC)],
  [/\.mm$/iu, StreamLanguage.define(objectiveCpp)],
  [/\.go$/iu, StreamLanguage.define(go)],
  [/\.rs$/iu, StreamLanguage.define(rust)],
  [/\.(?:s|asm)$/iu, StreamLanguage.define(gas)],
  [/\.(?:sh|bash|zsh|bashrc|zshrc)$/iu, StreamLanguage.define(shell)],
  [/^CMakeLists\.txt$|\.cmake$/iu, StreamLanguage.define(cmake)],
  [/\.sql$/iu, StreamLanguage.define(standardSQL)],
  [/\.ya?ml$/iu, StreamLanguage.define(yaml)],
  [/\.toml$/iu, StreamLanguage.define(toml)],
]

function fileName(path: Nullable<string>): string {
  return (
    path
      ?.split(/[\\/]/u)
      .pop()
      ?.replace(/(\.\w+)[?#].*$/u, '$1') ?? ''
  )
}

export function isCodeViewerPythonPath(path: Nullable<string>): boolean {
  return pythonFile.test(fileName(path))
}

export function resolveCodeViewerLanguage(path: Nullable<string>): Extension[] {
  const name = fileName(path)
  const match = languages.find(([pattern]) => pattern.test(name))
  return match ? [match[1]] : []
}

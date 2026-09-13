import type { Plugin } from 'vite'

/** 全局样式表单独成块时的块名；产物里对应 `assets/global-styles-[hash].css`。 */
export const RendererGlobalStylesChunkName = 'global-styles'

/** 渲染进程的全局样式入口模块（见 src/renderer/src/globalStyles.ts）。 */
const RendererGlobalStylesModulePattern = /[\\/]src[\\/]renderer[\\/]src[\\/]globalStyles\.ts$/u

const StylesheetLinkPattern = /<link\b[^>]*\brel="stylesheet"[^>]*>/gu

// —— 为什么生产构建要单独处理 ——
// 开发态样式按模块求值顺序注入，globalStyles 是入口的第一个导入，全局样式表自然排在最前。生产构建
// 按块拼样式：入口直接引用的共享块（会话气泡、滚动导航、文件改动卡片……）各自的样式先链接，入口自己的
// 样式最后链接，于是合在入口里的全局样式表反而排到这些块的 CSS Module 后面，同特异性时原语赢。
// 这里把 globalStyles（连同它引入的 index.css）单独成块，让全局样式落进自己的样式表文件，再把这张
// 样式表的链接挪到 head 里所有样式表之前；其余样式保持 Vite 原有的顺序。懒加载块的样式运行时追加到
// head 末尾，本来就在它之后。
export function createRendererGlobalStylesheetPlugin(): Plugin {
  return {
    name: 'renderer-global-stylesheet-plugin',
    apply: 'build',
    config() {
      return {
        build: {
          rollupOptions: {
            output: {
              codeSplitting: {
                groups: [
                  {
                    name: RendererGlobalStylesChunkName,
                    test: RendererGlobalStylesModulePattern,
                  },
                ],
              },
            },
          },
        },
      }
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        const stylesheet = Object.values(bundle ?? {}).find(
          (output) =>
            output.type === 'asset' && output.names.includes(`${RendererGlobalStylesChunkName}.css`)
        )
        if (!stylesheet) {
          throw new Error(
            '全局样式表没有单独成块：检查 globalStyles.ts 是否仍是渲染进程入口的第一个导入。'
          )
        }
        return moveStylesheetFirst(html, stylesheet.fileName)
      },
    },
  }
}

/** 把指向 `fileName` 的样式表链接挪到 HTML 里第一张样式表之前；其余链接的相对顺序不变。 */
export function moveStylesheetFirst(html: string, fileName: string): string {
  const links = [...html.matchAll(StylesheetLinkPattern)]
  const target = links.find((link) => link[0].includes(`/${fileName}"`))
  if (!target) throw new Error(`index.html 里没有 ${fileName} 的样式表链接。`)

  const first = links[0]
  if (!first || first.index === target.index) return html

  const lineStart = html.lastIndexOf('\n', target.index) + 1
  const lineEnd = target.index + target[0].length
  const ownLine = html.slice(lineStart, target.index).trim() === '' && html[lineEnd] === '\n'
  const removeStart = ownLine ? lineStart : target.index
  const removeEnd = ownLine ? lineEnd + 1 : lineEnd
  const firstLineStart = html.lastIndexOf('\n', first.index) + 1
  const indent = html.slice(firstLineStart, first.index)
  const withoutTarget = html.slice(0, removeStart) + html.slice(removeEnd)

  return `${withoutTarget.slice(0, first.index)}${target[0]}\n${indent}${withoutTarget.slice(first.index)}`
}

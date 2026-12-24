// 用途：将 Office 文件预览器和专用 worker 构建到官方 Office 归档中。
import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'vite'

export async function buildOfficePreview(repository, outDir) {
  const source = join(repository, 'src/renderer/src/features/codeViewer/office/standalone')
  await mkdir(outDir, { recursive: true })
  await build({
    root: repository,
    configFile: false,
    publicDir: false,
    envDir: false,
    logLevel: 'warn',
    esbuild: { jsx: 'automatic' },
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
      'import.meta.url': 'location.href',
    },
    build: {
      outDir,
      emptyOutDir: false,
      reportCompressedSize: false,
      target: 'es2022',
      lib: {
        entry: join(source, 'officePreviewEntry.tsx'),
        name: 'VelarOfficePreview',
        formats: ['iife'],
        fileName: () => 'preview.js',
      },
    },
  })
  await copyFile(join(source, 'index.html'), join(outDir, 'index.html'))
}

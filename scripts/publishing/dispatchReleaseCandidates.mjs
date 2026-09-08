#!/usr/bin/env node
// 用途：阻止旧版 GitHub Actions 一键发布入口再次触发远端构建；正式发布只走本机原生平台脚本。
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const disabledMessage =
  'GitHub Actions 发布链路已禁用；请使用 bun run release 在当前原生平台本机构建、上传并汇总 catalog。'

function rejectDisabledDispatch() {
  throw new Error(disabledMessage)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.error(`✗ ${disabledMessage}`)
  process.exitCode = 1
}

export { disabledMessage, rejectDisabledDispatch }

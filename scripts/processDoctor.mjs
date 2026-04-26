// 输出高风险开发进程和当前进程限制，用于排查本地进程占用问题。
import { classifyProcess, formatProcess, readProcessLimits, readProcesses } from './processShared.mjs'

const processes = readProcesses()
const limits = readProcessLimits()

const groups = new Map()

for (const processInfo of processes) {
  const kind = classifyProcess(processInfo)
  if (!kind) continue

  const bucket = groups.get(kind) ?? []
  bucket.push(processInfo)
  groups.set(kind, bucket)
}

console.log('进程限制')
console.log(`- launchctl maxproc: ${limits.launchctl || 'unknown'}`)
console.log(`- shell ulimit -u: ${limits.shellLimit || 'unknown'}`)
console.log('')

if (!groups.size) {
  console.log('没有发现高风险开发进程。')
  process.exit(0)
}

console.log('高风险开发进程概览')

for (const [kind, bucket] of [...groups.entries()].sort((left, right) => right[1].length - left[1].length)) {
  console.log(`- ${kind}: ${bucket.length}`)
}

console.log('')

for (const [kind, bucket] of groups.entries()) {
  console.log(`[${kind}]`)
  bucket.slice(0, 12).forEach((processInfo) => {
    console.log(formatProcess(processInfo))
  })

  if (bucket.length > 12) {
    console.log(`... 其余 ${bucket.length - 12} 个未显示`)
  }

  console.log('')
}

console.log('建议')
console.log('- 先运行 `npm run cleanup:proc` 清理当前仓库相关残留进程')
console.log('- 如果还反复出现，再运行 `npm run cleanup:proc:aggressive` 清理 WebStorm 语言服务相关进程')

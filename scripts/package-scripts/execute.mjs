// 用途：用 Bun Shell 执行已登记命令，参数逐项传入而不交系统 shell 二次解释。
import { $ } from 'bun'

const [command, ...args] = process.argv.slice(2)
if (!command) throw new Error('Expected a registered command')

// 只有仓库登记的命令文本使用 shell 语法；调用方参数始终是字面值。
process.exitCode = (await $`${{ raw: command }} ${args}`.nothrow()).exitCode

# 项目工具

## 确认项目与执行位置

从当前环境的项目列表和用户需求确认实际项目目录。会话的执行目录保持固定，绑定项目或切换页面不会改变 `process.cwd()`。工作树提供 `scripts/project-tools.js` 时，优先用 `project(目录名或绝对路径)` 选项目，不重复编写辅助脚本。重名时使用绝对路径。顶层方法按执行目录操作；项目工具的 `projectRoot` 指向这次操作的项目，不从当前页面推断。

绑定项目帮助定位任务环境，不限制可以操作的其他本机目录，也不代表新增任务或授权。多个项目分别检索、修改和核验。

## 检索与理解代码

复用项目搜索结果或当前页面提供的实际路径。只有文件名时，用 `p.files(glob)` 查路径；知道符号或原文时，直接搜索内容并使用返回的文件路径。读取项目相对路径时以 `projectRoot` 为基准。遇到 `ENOENT`，重新定位该文件；批量读取互不依赖的文件时继续读取其余文件，并报告缺失项。

普通读取用 `p.read`、`p.lines`、`p.ls`，从 `text` 取内容并检查 `truncated`；专项依赖复用项目或能力实际提供的包。少量命中给原文和邻近行，路径行号与正文分开；大量命中按文件汇总命中数和代表行，说明范围、遗漏与续读位置。已有完整片段足以编辑时直接复用，截短行只供定位。

文案与字面片段用文本搜索；定义、引用和调用关系优先使用 `import {query} from 'velaros:code'` 的 `query()`。语义查询不可用时，定向阅读源码和引用，不把文本命中当成语义证明。无匹配时沿 import 与包导出查依赖，不递归扫描整个 node_modules。

```js
import { project } from './scripts/project-tools.js'
const p = project(projectRoot)
const hits = await p.rg(String.raw`\bTODO\(`)
console.log(hits)
```

`p.rg` 使用正则，退出码 1 且无错误表示未命中。命令优先用 `p.run(['git', 'status', '--short'])`，未暂存差异用 `p.diff()`。检查 `exitCode`、`timedOut`、`stderr` 和 `truncated`。只有封装不支持所需功能时才用底层能力，例如多组 `-e`、固定字符串 `-F` 用 ripgrep，管道或自定义环境用 execa。按依赖目录的 `runtimeImport` 导入，显式指定项目 `cwd`、超时和非交互输入。

## 修改与核验

修改绑定项目的源码、配置或文档时，普通文本优先用 `p.edit`，它通过 `import {commit} from 'velaros:project'` 的 `commit()` 提交同一项目的事务。多项变更传数组，路径相对 `p.cwd`。权限拒绝时停止，不改用底层写入。

聊天中的「本轮改动」只按成功应用的项目事务统计，并从回执保留可审核补丁。能够用项目事务完成时，把它作为写入入口，避免先用 shell、编辑器或 `node:fs` 改完再补提交。这里的 `commit` 是项目文件事务，与 `git commit` 是不同操作。

```js
const receipt = await p.edit({ path: 'src/a.ts', oldText: '完整原文', newText: '替换内容' })
```

片段替换要求原文唯一，宿主核对后保留片段外字节。全文编辑的 `before` 必须是完整读取的原文，不能使用截断结果。需要字节基线、移动或自定 `requestId` 时才直接用 `velaros:project` 的 `commit({projectRoot: p.cwd, changes})`，字节基线使用 `node:fs/promises` 一次读取的 Buffer。新建用 `before: null`，删除用 `after: null`；大段原文可使用执行协议的原文绑定。

按需从 `velaros:project` 导入 `inspect`、`undo`，传入相同的 `projectRoot`。`edit` 和 `commit` 回执中的 `status: applied` 表示提交完成，`changed: false` 表示没有改动；同一 `requestId` 重试返回原事务。通过实际 `diff`、`changedFiles` 核验本次写入；回执被截断时按需 `inspect({ projectRoot, changeRef, path, offset })`，沿 `nextOffset` 续读。回执丢失时先检查项目最近事务，不为补记录重复提交。

撤回使用 `undo({ projectRoot, changeRef })`，宿主核对当前文件后整批撤回。遇到冲突保留后续修改，`alreadyUndone: true` 表示已经撤回。

格式化、代码生成与批量重构可以直接使用项目工具链、Node 或命令；核验真实退出状态、磁盘内容和必要相关测试，不为生成统计重复写入。只有需要最新内容或处理冲突时才重读文件。

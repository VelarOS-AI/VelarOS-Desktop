# 项目工作流

## 确认项目与执行位置

从当前环境的项目列表和用户需求确认实际项目目录。会话的执行目录保持固定，绑定项目或切换页面不会改变 `process.cwd()`。

绑定项目帮助定位任务环境，不限制可以操作的其他本机目录，也不代表新增任务或授权。多个项目分别检索、修改和核验。

## 会话脚本：先封装，再复用

多轮任务先看有没有可复用的会话脚本（清单见每次执行的 `index.json` 和 `runtime.environment.preloadedScripts`），能复用就导入，需要调整就改写。没有可用的就在 `index.json` 的 `scriptWorkspace/scripts/` 下新建小脚本，把所有会重复的内容一次定义好并导出：项目路径、常量、配置、读写/搜索/修改/运行命令/核验的函数。脚本保存在独立于项目工作树的目录，跨执行保留，可以随时修改或删除。

复杂任务在第一次写脚本时就把它写完整，并在同一轮导入执行；后续程序直接 `import` 复用，不再重复写同样的函数或路径。脚本首行写 `// @preload` 可让源码随下一帧送达。简单或一次性任务直接完成，不必建脚本。

脚本直接使用 Node 内置模块和宿主提供的 npm 包；可用包、版本与导入名以 `runtime.inventory.packages` 为准（含 `name`、`runtimeImport`、`fallbackVersion`），宿主包用 `runtimeImport` 导入，工作区依赖按包名解析。需要跨执行保存的数据（而不是代码）仍写入文件或 store。

## 检索与理解代码

跨文件搜索时，若当前执行模式提供 `velaros:environment`，先用 `prepare({tool:"rg",reason:"检索项目文本"})` 复用或申请 ripgrep。收到 `available` 或 `installed` 后，用 `node:child_process` 的 `execFile` 执行回执中的 `executable`。退出码 1 表示无匹配。拒绝后不重复申请。环境不可用时可用 Node 文件系统 API 定位。按行读取，只打印需要的片段。读取完整原文后再编辑，截短的行只用于定位。

文案与字面片段用文本搜索；定义、引用和调用关系优先使用 `import {query} from 'velaros:code'` 的 `query()`。无匹配时沿 import 与包导出查依赖，不递归扫描整个 node_modules。遇到 `ENOENT` 重新定位该文件，并报告缺失项。

## 修改与核验

通过 `import {commit} from 'velaros:project'` 的 `commit()` 提交项目事务，可把常用参数封装进自己的会话脚本。片段替换传完整且唯一的 `oldText`/`newText`；多项变更传数组；全文编辑的 `before` 必须是完整读取的原文，不能使用截断结果。新建用 `before: null`，删除用 `after: null`；大段原文使用执行协议的原文绑定。权限拒绝时停止，不改用底层写入。

聊天中的「本轮改动」按成功应用的项目事务统计，并保留可审核补丁。这里的 `commit` 是项目文件事务，与 `git commit` 是不同操作。

回执中的 `status: applied` 表示提交完成，`changed: false` 表示没有改动；同一 `requestId` 重试返回原事务。通过实际 `diff`、`changedFiles` 核验本次写入；回执被截断时按需 `inspect({ projectRoot, changeRef, path, offset })`，沿 `nextOffset` 续读。回执丢失时先检查项目最近事务，不为补记录重复提交。撤回使用 `undo({ projectRoot, changeRef })`，遇到冲突保留后续修改。

格式化、代码生成与批量重构可以直接使用项目工具链、Node 或命令；核验真实退出状态、磁盘内容和必要相关测试，不为生成统计重复写入。只有需要最新内容或处理冲突时才重读文件。

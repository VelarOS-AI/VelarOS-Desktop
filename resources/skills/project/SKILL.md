# 项目技能

## 确认项目与执行位置

根据用户要求和 `runtime.environment.projects` 确认项目根目录。绑定项目或切换页面不会改变 `process.cwd()`，也不会授予额外权限。跨项目任务分别指定根目录，分别检索、修改和核验。

## 检索与理解代码

简单读取和路径处理用 Node 原生 API。重复的检索和核验逻辑先封装为会话脚本，后续直接复用。按 `runtime.inventory.packages` 确认可用包，用 `runtimeImport` 导入宿主包，按包名导入项目依赖。

- 按模式批量定位文件可用 `globby`，将 `cwd` 指向目标项目。沿导入和包导出追踪依赖，避免递归扫描整个 `node_modules`。
- 跨文件查找文本时，若已准备 `rg`，使用 `runtime.environment.preparedTools` 中的绝对路径。执行外部命令优先用可用的 `execa`，参数按数组传入。用 `reject: false` 接收非零退出码，区分无匹配（1）、执行错误和超时。工具不可用时用 Node 文件系统 API，授权被拒后不要重复申请或绕过限制。
- 查定义、引用和调用关系时，优先使用 `velaros:code` 的 `query()`。遇到 `ENOENT` 先重新定位文件。只输出相关行，截断结果仅用于定位。

## 修改与核验

通过 `import {commit} from 'velaros:project'` 的 `commit()` 提交项目文件事务。它会生成可审核的「本轮改动」，不会执行 Git 提交。权限被拒时停止写入。

- 先读取完整原文。片段替换提供唯一匹配的 `oldText` 和对应的 `newText`，全文编辑的 `before` 必须是完整原文。新建用 `before: null`，删除用 `after: null`。多项变更放在同一个 `changes` 数组，大段原文用执行协议的原文绑定。
- 检查回执的 `status`、`changed`、`changedFiles` 和 `diff`。`status: applied` 表示事务已提交，`changed: false` 表示内容未变。回执丢失时先查最近事务，同一 `requestId` 重试返回原事务。不要为补记录重复写入。
- 回执截断时用 `inspect({ projectRoot, changeRef, path, offset })` 沿 `nextOffset` 续读。需要独立比较两份文本时可用 `diff` 包。撤回用 `undo({ projectRoot, changeRef })`，遇到冲突保留后续修改。
- 格式化、代码生成和批量重构可使用项目工具链。核对实际退出状态和产物，运行与改动相关的测试。仅在需要最新内容或处理冲突时重读文件。

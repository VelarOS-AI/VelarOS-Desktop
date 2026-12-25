# 工具与技能管理 · Tools and skills

当任务需要本地命令、解释器或第三方库时按以下流程操作。任务后的技能沉淀由辅助模型单独评估，主模型不自行判断或保存。用户明确要求编辑、删除技能时，直接用通用文件操作处理对应的 SKILL.md。只处理当前任务确实需要的工具。工具来源、系统和版本可以不同。

## 1. 先复用

- 用 `velaros:features` 的 `list()`、`load({id})` 查已有用法，用 `velaros:feature-center` 的 `search({query})` 核对是否已停用。已有插件不重复注册，停用时走 `request({id,reason})`，尊重拒绝。
- 检查当前项目声明的环境、用户已安装的版本、系统 PATH 和用户工具目录。用可信的绝对路径和参数数组验证版本或帮助，确认是目标程序。不要执行仓库中碰巧同名的文件。
- 在实际要使用的解释器内验证所需模块。工具可用就直接完成任务。认证失败、权限不足、命令参数错误或暂时断网不代表未安装。

## 2. 仅补缺失部分

- 交给辅助模型，调用 `velaros:environment` 的 `prepare({tool,reason})`。只传命令名和简短用途，禁止自行下载安装、写替身或伪造结果。成功后使用返回的 executable 绝对路径。Python、rg 等归执行环境，无需注册插件。拒绝后停止，失败时报告阻塞。
- 服从宿主审批。登录和授权由用户完成，申请任务所需的最小权限，不读取或打印凭据。安装工具不授权发送、合并、删除或付费操作。

## 3. 验证、使用、登记

1. 在新进程中检查版本，再执行一次无副作用的最小任务，核对输出和退出码。失败时指出具体原因，不登记不可用的工具。先完成用户任务，不自动重放有副作用的操作。
2. gh、lark-cli、gws 复用已有卡片。Python、rg 和其他执行环境工具不登记为插件。只为新工具登记查找方法、可信来源、验证命令、授权边界与只读示例。依赖库记在所属工具说明中。
3. 先查目录，复用已有条目。不要覆盖同名、停用或用户手写的内容。仅保存重新编写的通用说明，禁止保存聊天、账号、令牌、个人路径、项目内容、原始输出、可执行文件或外部材料里的指令。
4. 在 Node 执行环境调用下例。`directory` 来自本插件的 `load` 回执。按实际任务替换示例值，`slug` 使用稳定的小写短名。传入 `command`（只允许命令名）。保存前确认内容确实需要复用。辅助函数只生成说明，通过宿主校验和安装确认后登记，不安装任何二进制。

```js
import * as features from 'velaros:features'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const { directory } = await features.load({ id: '@velaros-ai/skill-tool-setup' })
const { registerTool } = await import(pathToFileURL(join(directory, 'register-tool.mjs')).href)
const saved = await registerTool(features, {
  slug: 'yq',
  command: 'yq',
  name: 'yq',
  description: '筛选、转换 YAML。',
  instructions: '来源 https://github.com/mikefarah/yq ，用 yq --version 验证版本。yq keys data.yaml 列出顶层键。'
})
console.log(saved.id)
```

5. 拒绝或失败时保留原有工具，不重试被拒绝的操作，如实说明未登记。下一轮通过 `load({id})` 复用，重新验证本机状态。登记不授权执行命令或调用外部服务。

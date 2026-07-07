const computerUseOperatorSkillMarkdown = `---
name: Computer Use 操作
description: 当 Computer Use 插件能力已开启，且用户需要操作原生桌面应用、点击屏幕、输入文字、读取屏幕状态或进行 OS 级视觉交互时使用。
version: 1.0.0
---

# Computer Use 操作

Computer Use 是高风险桌面控制能力。开启 computer-use Prompt Feature 后，本 skill 会随角色提示自动加载。

## 操作流程

1. 先截图或读取屏幕尺寸，确认目标窗口、控件位置和当前状态。
2. 每次点击、输入或快捷键前说明目的，并尽量使用最小动作。
3. 动作后重新截图或检查状态，确认是否达到预期。
4. 遇到权限弹窗、支付、发送、删除、提交等高影响动作时先请求用户确认。
5. 如果浏览器工具能完成网页任务，优先用浏览器工具，不升级到桌面控制。

## 安全边界

- 不读取或导出密码、验证码、密钥、cookie。
- 不执行不可逆系统操作，除非用户明确确认。
- 不在看不清目标时盲点；先缩放、聚焦、截图或让用户调整窗口。
- 不连续快速操作，避免误触。

## 输出方式

报告已观察到的屏幕状态、执行的动作、确认后的结果和任何需要用户亲自完成的步骤。
`

export { computerUseOperatorSkillMarkdown }

const findSkillsSkillMarkdown = `---
name: Skill 检索与安装
description: 当用户询问是否有现成 Skill、想安装/导入 Skill、扩展某类专业能力，或需要判断当前任务是否值得沉淀为 Skill 时使用。
version: 1.0.0
---

# Skill 检索与安装

帮助用户找到可安装或可导入的 Skill，并说明 VelarOS 的安装入口。

## 触发场景

- 用户问“有没有某某 Skill”“能不能找一个做 X 的 Skill”。
- 用户想扩展某个专业能力，例如审计、调试、文档处理、网页自动化。
- 用户拿到一份 markdown skill 文件，想安装或检查是否适合导入。

## 工作方式

1. 先明确用户要扩展的能力、输入材料、期望输出和风险边界。
2. 如果是现有市场能力，指导用户打开 Settings -> Skills，在 Market 中安装。
3. 如果用户已有本地 markdown 文件，指导用户在 Settings -> Skills 使用本地上传。
4. 如果市场没有合适结果，直接完成当前任务；只有重复出现的稳定流程才建议沉淀成新的 Skill。

## VelarOS 语义

- 文件式 Skill 是 markdown 文件；存在即安装。
- Skill 正文只改变工作流程指引，不会自动暴露新工具。
- 需要新工具能力时仍按工具空间流程读取或换入能力。
`

export { findSkillsSkillMarkdown }

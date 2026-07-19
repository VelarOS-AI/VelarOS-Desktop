const webDataHarvestSkillMarkdown = `---
name: 网页数据采集成表
description: 把网页上的列表、表格、搜索结果抓取整理成结构化表格交付时使用；用户说"抓取/采集/爬一下/整理成表"触发。
version: 1.0.0
---

# 网页数据采集成表

把网页数据变成用户可用的结构化交付物，而不是一段贴出来的文字。

## 工作流程

1. browser_act(action:'navigate') 打开目标页，browser_inspect_page 确认数据区结构与字段。
2. 用 browser_extract 提取数据（正文/表格/列表按 action 选）；多页列表先在第 1 页小样本验证字段完整性，再逐页翻页提取，翻页间确认页面加载完成。
3. 撞到登录墙、验证码、支付确认：立即停手交给用户处理，用户完成后重新检查页面再继续。
4. 数据量大时先给约 10 行预览请用户确认字段与格式，确认后再跑全量。
5. 交付用 export_workspace_file 导出 CSV 或表格文件，附字段说明、数据来源 URL 与采集时间；缺失值显式标注而不是留空猜测。

## 硬规则

- 不要在未验证字段结构前跑全量采集。
- 站点条款明确禁止抓取或需要绕过反爬机制时停手并告知用户。
`

export { webDataHarvestSkillMarkdown }

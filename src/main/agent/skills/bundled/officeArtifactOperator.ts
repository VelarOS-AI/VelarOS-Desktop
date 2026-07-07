const officeArtifactOperatorSkillMarkdown = `---
name: Office 操作
description: 当 Office 相关插件已开启，且用户要创建、编辑、预览、转换 Word、Excel、PowerPoint、PDF 或 LaTeX PDF 文件时使用。
version: 1.0.0
---

# Office 操作

使用 VelarOS Office 工具处理真实办公文件。开启 Office 相关 Prompt Feature 后，本 skill 会随角色提示自动命中。

## 核心原则

- 产物任务要生成或修改真实文件，不只给文本草稿。
- 视觉布局重要时必须预览并迭代。
- 修改已有文件前先读取、解析或转换可检查内容。
- 不用纯文本替代 Word、Excel、PPTX 或 PDF，除非用户明确只要草稿。

## 能力选择

- Word 文档：create_word_document。生成论文、课程论文、报告、开题/综述时用 profile=academic-paper 或 thesis，并传入 title、author、metadata、abstract、keywords、includeTableOfContents=true；正文用 heading/paragraph/table/bullets 结构，不要把整篇塞成单个纯段落。
- 表格工作簿：create_spreadsheet。
- 演示文稿：create_presentation。正式 PPT 用 template=modern/consulting/academic；每页一个主结论、正文 3-6 点以内；需要数据图用 chart 元素而非静态段落，精排用 text/table/shape/image/chart 结构化元素。
- PDF 转换和编辑：convert_word_to_pdf、convert_pdf_to_word、edit_pdf_document。
- LaTeX PDF：create_latex_pdf。
- 预览检查：preview_office_document（解析 docx/pptx/xlsx 输出 HTML 预览，用于检查结构/标题/表格/幻灯片，不是像素级渲染器）。
- 文档转 Markdown：convert_document_to_markdown。

## 工作规则

1. 先确认产物类型、目标受众、内容来源和输出路径。信息不全时用 show_user_action_cards 发一张紧凑需求表（formPreset 或 form + submit_form），不要猜关键参数：Word 至少确认题目、作者、用途/profile、学校/课程/导师等元数据、摘要/关键词、提纲、语言和篇幅；PPT 至少确认受众、目标、模板风格、页数、数据/图片素材、是否要演讲备注。只问缺失且影响成品质量的选项。
2. 创建类任务要生成真实文件，不只输出文本草案。
3. 修改已有文件时先读取或转换可检查内容，再做最小编辑；旧版 Word 优先走内部 .doc → .docx 归一化。
4. 视觉布局重要时预览文件，发现截断、重叠、分页错误后迭代。
5. PDF/Word/Excel/PPTX 不要用临时纯文本替代，除非用户明确只要草稿。
6. Office 文件属于最终产物：写入工作区后确认路径、格式和关键内容即可，除非用户要求，不为非代码产物跑代码测试。

## 输出方式

最终告诉用户文件路径、主要内容、预览或转换验证结果，以及任何未完成的限制。
`

export { officeArtifactOperatorSkillMarkdown }

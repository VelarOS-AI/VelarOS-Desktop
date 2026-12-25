import type { DesktopPluginManifest } from '@velaros/ipc'

/** 目录介绍可随 Desktop 更新，已发布归档和随包 Skill 的原始清单保持不变。 */
const descriptions = {
  browser: {
    zh: '自动打开网页、点击按钮、填写表单，提取页面上的信息。',
    en: 'Open web pages, click buttons, fill forms and extract information.',
  },
  computeruse: {
    zh: '操作桌面应用，帮你点击控件、输入文字、使用快捷键。',
    en: 'Control desktop apps by clicking buttons, typing text and using shortcuts.',
  },
  markitdown: {
    zh: '把 PDF、Office 文档或网页转成 Markdown，方便摘录和整理。',
    en: 'Convert PDFs, Office files and web pages to Markdown for your notes.',
  },
  office: {
    zh: '制作 Word 文档、Excel 表格和演示文稿，阅读或编辑 PDF。',
    en: 'Create Word, Excel and PowerPoint files, and read or edit PDFs.',
  },
  python: {
    zh: '用 Python 批量读写文件、分析表格、绘制图表或处理图片。',
    en: 'Use Python to read and write files in batches, analyze tables, plot charts or process images.',
  },
} satisfies Record<DesktopPluginManifest['runtime'], { zh: string; en: string }>

export function officialPluginText(manifest: DesktopPluginManifest): DesktopPluginManifest {
  const english = manifest.translations?.['en-US']
  if (!english || manifest.defaultLocale !== 'zh-CN' || manifest.id !== manifest.runtime)
    return manifest
  const { zh, en } = descriptions[manifest.runtime]
  return {
    ...manifest,
    description: zh,
    translations: { ...manifest.translations, 'en-US': { ...english, description: en } },
  }
}

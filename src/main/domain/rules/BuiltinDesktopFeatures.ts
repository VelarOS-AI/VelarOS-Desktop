/** 由宿主随包提供的产品入口。运行资源随发行物提供，用户开关只控制激活。 */
export const BuiltinDesktopFeatures = [
  {
    category: 'extension',
    id: 'scheduled-tasks',
    name: '定时任务',
    description: '让任务按时自动执行，随时查看运行记录或暂停计划。',
    defaultLocale: 'zh-CN',
    translations: {
      'en-US': {
        name: 'Scheduled tasks',
        description: 'Run tasks on a schedule, review past runs or pause a schedule.',
      },
    },
    pro: true,
  },
  {
    category: 'extension',
    id: 'people',
    name: '人才中心',
    description: '从人才库招募成员，设置工作要求和默认插件，再将成员绑定到会话。',
    defaultLocale: 'zh-CN',
    translations: {
      'en-US': {
        name: 'Talent center',
        description:
          'Recruit members, set their instructions and default plugins, then link a member to a conversation.',
      },
    },
    pro: true,
  },
  {
    category: 'extension',
    id: 'memory',
    name: '长期记忆',
    description: '记住你的偏好和项目约定，在后续对话中沿用，省去重复说明。',
    defaultLocale: 'zh-CN',
    translations: {
      'en-US': {
        name: 'Long-term memory',
        description: 'Remember preferences and project conventions across conversations.',
      },
    },
    pro: true,
  },
  {
    category: 'extension',
    id: 'mcp-server',
    name: 'MCP 服务',
    description: '允许本机 MCP 客户端打开页面、查看或暂停定时任务、调用授权工具。',
    defaultLocale: 'zh-CN',
    translations: {
      'en-US': {
        name: 'MCP Server',
        description:
          'Let authorized local MCP clients open pages, list or pause tasks and run selected tools.',
      },
    },
    pro: false,
  },
] as const

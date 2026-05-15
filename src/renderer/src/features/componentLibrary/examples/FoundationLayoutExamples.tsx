import { type ReactElement,useState } from 'react'

import {
  Badge,
  Button,
  Card,
  Center,
  Col,
  DescriptionItem,
  DescriptionList,
  Divider,
  Empty,
  Flex,
  Grid,
  Inline,
  List,
  ListGroup,
  ListGroupItem,
  Panel,
  Paragraph,
  Row,
  ScrollArea,
  Separator,
  Space,
  Stack,
  Switch,
  TabsContent,
  Tag,
  Text,
  Title,
} from '@velaros/ui-foundation'
import { AppShell, CollapsibleNav } from '@velaros/ui-velar'

import { SettingsTabsFrame } from '@components/settings'
import { useIsChinese } from '@/features/componentLibrary/examples/foundationExampleHooks'
import { useI18n } from '@/i18n/core/I18nProvider'

function SettingsShellTabsPreview(): ReactElement {
  const [tab, setTab] = useState('system')
  const { t } = useI18n()

  return (
    <div data-library-settings-tabs-preview>
      <SettingsTabsFrame
        title={t('settings.title')}
        tabs={[
          { value: 'system', label: t('settings.tabSystem') },
          { value: 'model', label: t('settings.tabModel') },
        ]}
        value={tab}
        onValueChange={setTab}
      >
        <TabsContent value="system">
          <Panel variant="inset">{t('componentLibrary.exampleLayoutSystemSections')}</Panel>
        </TabsContent>
        <TabsContent value="model">
          <Panel variant="inset">{t('componentLibrary.exampleLayoutModelTab')}</Panel>
        </TabsContent>
      </SettingsTabsFrame>
    </div>
  )
}

export function LayoutPrimitiveExamples(): ReactElement {
  const [shellCollapsed, setShellCollapsed] = useState(false)
  const [closableTagOn, setClosableTagOn] = useState(true)
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
      <Card
        title={isZh ? '布局工具箱' : 'Layout toolkit'}
        size="sm"
        extra={<Badge variant="secondary">{isZh ? '轻量 antd 风' : 'Light antd-style'}</Badge>}
      >
        <Stack gap="md">
          <Grid columns={2} gap="md">
            <Stack gap="xs">
              <Text tone="strong">Flex</Text>
              <Flex justify="between" align="center" gap="sm">
                <Text tone="caption">{isZh ? '水平分布' : 'Horizontal'}</Text>
                <Button size="sm" variant="outline">
                  {isZh ? '操作' : 'Action'}
                </Button>
              </Flex>
            </Stack>
            <Stack gap="xs">
              <Text tone="strong">Space</Text>
              <Space split="|" size="sm">
                <Badge variant="outline">A</Badge>
                <Badge variant="outline">B</Badge>
                <Badge variant="outline">C</Badge>
              </Space>
            </Stack>
          </Grid>
          <Row gutter="sm" align="middle">
            <Col span={8}>
              <Panel variant="inset">
                <Text tone="caption">8 / 24</Text>
              </Panel>
            </Col>
            <Col span={16}>
              <Panel variant="inset">
                <Text tone="caption">16 / 24</Text>
              </Panel>
            </Col>
          </Row>
          <ListGroup
            header={isZh ? 'ListGroup' : 'ListGroup'}
            footer={
              <Text tone="caption">
                {isZh ? '贴近 antd List 的信息分组' : 'antd-like list grouping'}
              </Text>
            }
          >
            <ListGroupItem interactive>{isZh ? '可点击行' : 'Interactive row'}</ListGroupItem>
            <ListGroupItem>{isZh ? '静态行' : 'Static row'}</ListGroupItem>
          </ListGroup>
          <Divider type="dashed">
            {isZh
              ? 'Typography · Descriptions · Tag · Empty'
              : 'Typography · Descriptions · Tag · Empty'}
          </Divider>
          <Stack gap="xs">
            <Title level={5}>{isZh ? 'Title level 5' : 'Title level 5'}</Title>
            <Paragraph tone="secondary" spacing="sm">
              {isZh
                ? 'Paragraph：长文案请用 Paragraph + tone，而不是裸露 p + style。'
                : 'Paragraph: prefer Paragraph + tone over raw styled <p>.'}
            </Paragraph>
          </Stack>
          <DescriptionList bordered columns={2}>
            <DescriptionItem label={isZh ? '名称' : 'Name'}>VelarOS</DescriptionItem>
            <DescriptionItem label={isZh ? '版本' : 'Version'}>0.1.0</DescriptionItem>
            <DescriptionItem label={isZh ? '说明' : 'Detail'} spanFull>
              {isZh
                ? 'spanFull：整行堆叠，贴近 antd Descriptions。'
                : 'spanFull: full-width stacked row.'}
            </DescriptionItem>
          </DescriptionList>
          <Inline gap="sm" wrap="wrap" align="center">
            <Tag variant="info">info</Tag>
            <Tag variant="success">success</Tag>
            {closableTagOn ? (
              <Tag
                variant="outline"
                closable
                onClose={() => setClosableTagOn(false)}
                closeLabel={isZh ? '移除' : 'Remove'}
              >
                closable
              </Tag>
            ) : (
              <Text tone="caption">{isZh ? '可关闭标签已移除' : 'Closable tag removed'}</Text>
            )}
          </Inline>
          <Panel variant="inset" className="min-h-0 overflow-hidden p-0">
            <Center className="min-h-[100px]">
              <Empty
                imageSize="sm"
                image={<span aria-hidden>📭</span>}
                title={<Title level={5}>{isZh ? '暂无数据' : 'No data'}</Title>}
                description={
                  <Text tone="caption">{isZh ? 'Empty + Center 组合' : 'Empty inside Center'}</Text>
                }
                extra={
                  <Button size="sm" variant="outline">
                    {isZh ? '操作' : 'Action'}
                  </Button>
                }
              />
            </Center>
          </Panel>
        </Stack>
      </Card>
      <Inline gap="sm" wrap="wrap">
        <Badge variant="secondary">{isZh ? '横向组合' : 'Inline group'}</Badge>
        <Button size="sm" variant="outline">
          {isZh ? '操作' : 'Action'}
        </Button>
      </Inline>
      <Separator />
      <ScrollArea axis="y" style={{ maxHeight: 88 }}>
        <List
          items={['Workspace', 'Chat', 'Debug', 'Settings']}
          keyExtractor={(item) => item}
          renderItem={(item) => (
            <Panel key={item} variant="inset">
              {item}
            </Panel>
          )}
        />
      </ScrollArea>
      <CollapsibleNav
        itemLabel={isZh ? '组件导航' : 'Component navigation'}
        selectedItemId="buttons"
        groups={[
          {
            id: 'foundation',
            title: isZh ? '基础组件' : 'Foundation',
            count: 2,
            items: [
              {
                id: 'buttons',
                label: 'Button / IconButton',
                description: isZh ? '命令与图标按钮' : 'Text & icon',
              },
              { id: 'fields', label: 'Input', description: isZh ? '表单输入' : 'Fields' },
            ],
          },
        ]}
      />
      <Separator />
      <Stack gap="xs">
        <Inline gap="sm" align="center" wrap="wrap">
          <Text tone="strong">AppShell</Text>
          <Switch
            size="sm"
            tone="neutral"
            checked={shellCollapsed}
            onCheckedChange={setShellCollapsed}
            aria-label={isZh ? '侧栏收起' : 'Sidebar collapsed'}
          />
          <Text tone="caption">
            {isZh
              ? '与 App.tsx 相同；此处用 className 压缩高度。'
              : 'Same contract as App.tsx; className constrains height here.'}
          </Text>
        </Inline>
        <div
          className="min-w-0 rounded-md border border-border bg-background"
          style={{ height: 220 }}
        >
          <AppShell
            embedded
            sidebarCollapsed={shellCollapsed}
            sidebar={
              <aside
                className="absolute left-0 top-0 z-10 box-border flex h-full flex-col border-r border-border bg-muted/50 p-2 text-[11px] leading-tight text-muted-foreground"
                style={{ width: shellCollapsed ? 78 : 240 }}
              >
                {isZh ? '侧栏占位' : 'Sidebar'}
              </aside>
            }
            header={
              <div className="flex h-9 shrink-0 items-center border-b border-border px-3 text-[11px] text-muted-foreground">
                {isZh ? '顶栏占位' : 'Top bar'}
              </div>
            }
          >
            <Panel variant="inset" className="m-2 text-[11px] text-muted-foreground">
              {isZh ? '主内容：Routes / 页面' : 'Main: routes / pages'}
            </Panel>
          </AppShell>
        </div>
      </Stack>
    </Stack>
  )
}

export const layoutRecommendations = [
  {
    id: 'project-discovery-roots-list',
    title: 'Editable scan roots list',
    description:
      'ProjectDiscoveryRootsPanel stacks dense rows with inline actions inside a settings card—compose from Stack, Inline, Button and border tokens instead of treating it as a separate catalog primitive.',
    code: `// components/business/system/ProjectDiscoveryRootsPanel.tsx
<Stack gap="sm">...</Stack>`,
  },
]

export const tabsRecommendations = [
  {
    id: 'local-tabs',
    title: 'Settings page shell',
    description:
      'Same as SettingsPage: ScrollArea + Stack + Tabs with title row and TabsList; each surface is a TabsContent. Prefer SettingsTabsFrame so the shell is not duplicated.',
    preview: <SettingsShellTabsPreview />,
    code: `// pages/SettingsPage.tsx — shell from components/settings/layout/SettingsTabsFrame.tsx
import { SettingsTabsFrame } from '@components/settings'
import { TabsContent } from '@velaros/ui-foundation'

<SettingsTabsFrame title={t('settings.title')} tabs={tabs} value={activeTab} onValueChange={setActiveTab}>
  <TabsContent value="system">
    <SystemSettingsSection />
  </TabsContent>
</SettingsTabsFrame>`,
  },
]

import { describe, expect, it } from 'vitest';

import {
  CHAR_ARCHIVE_INVALID_WARNING,
  CHAR_ARCHIVE_MISSING_WARNING,
  CHARACTER_ARCHIVE_PROMPT,
} from '@/autoTag/charArchive';
import { prepareTargetText } from '@/autoTag/clean';
import { injectImageTags } from '@/autoTag/protocol';
import { rebaseImagePositions } from '@/autoTag/rebase';
import { COMIC_DEFAULT_MAX_PAGES, parseComicPlan } from '@/comic/comicPlan';
import { parseImageTagContent, parseImageTags } from '@/st/imageTagRegex';
import {
  buildComicAdapter,
  comicPromptEntries,
  parseComicPromptBook,
  renderComicPromptEntry,
} from '@/comic/prompt';

const segments = [
  { id: 'P1', sourceLine: 0, text: '雨夜的车站，她回头看向来路。' },
  { id: 'P2', sourceLine: 1, text: '列车进站，他伸出手。' },
];

function planComment(total: number): string {
  return `<!-- comicPlan
- 第1页：雨夜重逢
- 总页数：${total}页
-->`;
}

function archiveComment(changes: unknown): string {
  return `<!-- bbiCharProfile\n${JSON.stringify({ changes })}\n-->`;
}

describe('漫画提示词文件', () => {
  it('内置文件保留 7 条启用规则，按 order 升序并跳过禁用条目', () => {
    const entries = comicPromptEntries();
    expect(entries).toHaveLength(7);
    expect(entries.map(entry => entry.order)).toEqual([950, 951, 952, 953, 954, 955, 957]);
    expect(entries.some(entry => entry.comment === '姿势与场景参考')).toBe(false);
    expect(entries[0].comment).toContain('出图总则');
    expect(entries[0].content).toContain('image###');
  });

  it('角色库占位符填入当前角色库，另外两个通用列表置空', () => {
    const entry = comicPromptEntries()[0];
    const rendered = renderComicPromptEntry(entry, '小雪：银发红瞳');
    expect(rendered).toContain('小雪：银发红瞳');
    expect(rendered).not.toContain('{{角色启用列表}}');
    expect(rendered).not.toContain('{{通用角色启用列表}}');
    expect(rendered).not.toContain('{{通用服装启用列表}}');
  });

  it('兼容标准世界书 entries 对象与数组，禁用条目跳过', () => {
    const entries = parseComicPromptBook({
      entries: {
        a: { order: 2, comment: '后', content: 'B', disable: true },
        b: { order: 3, comment: '三', content: 'C' },
        c: { order: 1, comment: '一', content: 'A' },
      },
    });
    expect(entries.map(entry => entry.content)).toEqual(['A', 'C']);
  });

  it('适配说明为画风前缀预留长度，并写明 2000 字符与本次页数上限', () => {
    const adapter = buildComicAdapter(120, 2000);
    expect(adapter).toContain('1880');
    expect(adapter).toContain('2000');
    expect(adapter).toContain('<now_plot>');
    expect(adapter).toContain('最多只出 2 页漫画');
    expect(adapter).toContain('NSFW');
    expect(adapter).toContain('亲密接触');
    expect(adapter).toContain('情欲高潮');
    expect(adapter).toContain('关键冲突');
    expect(adapter).toContain('通常一页即可');
    expect(adapter).toContain('优先于前面文件里按字数拆页');
    expect(adapter).toContain('上限是天花板');
  });

  it('适配说明追加同一次请求的角色档案契约', () => {
    const adapter = buildComicAdapter(120, 2000);
    expect(adapter).toContain(CHARACTER_ARCHIVE_PROMPT);
    expect(adapter).toContain('bbiCharProfile');
    expect(adapter).toContain('hair 必须');
    expect(adapter).toContain('eyes 必须');
    expect(adapter).toContain('body 必须同时写明稳定体型与胸型');
    expect(adapter).toContain('实时');
  });

  it('适配说明用角色库优先级与体型锁定覆盖世界书默认外貌', () => {
    const adapter = buildComicAdapter(120, 2000);
    expect(adapter).toContain('【角色固定外貌与体型锁定（优先于上方漫画规则）】');
    expect(adapter).toContain('每一页正文会单独作为该页完整的生图提示词发给生图模型');
    expect(adapter).toContain('看不到本说明、角色库、角色卡、世界书或前后页');
    expect(adapter).toContain('即使本页只用“她/他”指代、即使上一页已经写过');
    expect(adapter).toContain('至少包含发色、瞳色、体型与胸型');
    expect(adapter).toContain('【角色固定外貌库】为最高优先级来源');
    expect(adapter).toContain('优先于角色卡、世界书旧设定和通用示例');
    expect(adapter).toContain('每一页该角色第一次出现的格子里');
    expect(adapter).toContain('body=flat chest');
    expect(adapter).toContain('胸部平坦、平胸');
    expect(adapter).toContain('body=small breasts');
    expect(adapter).toContain('小胸、胸部小巧');
    expect(adapter).toContain('严禁把平胸、小胸改写成丰满、大胸、巨乳');
    expect(adapter).toContain('在本次角色档案的 body 字段补写');
    expect(adapter.indexOf('【角色固定外貌与体型锁定')).toBeGreaterThan(
      adapter.indexOf('每页正文最多'),
    );
    expect(adapter.indexOf('【角色固定外貌与体型锁定')).toBeLessThan(
      adapter.indexOf(CHARACTER_ARCHIVE_PROMPT),
    );
  });

  it('单楼上限随设置变化：上限 1 时说明只出一页，上限 3 时写三页', () => {
    expect(buildComicAdapter(0, 2000, 1)).toContain('最多只出 1 页漫画');
    expect(buildComicAdapter(0, 2000, 3)).toContain('最多只出 3 页漫画');
    expect(buildComicAdapter(0, 2000, 0)).toContain('最多只出 2 页漫画');
  });
});

describe('漫画输出解析', () => {
  it('忽略 now_plot 与思考块中的假图片，按页保留中文分镜与换行', () => {
    const raw = `<thinking>image###思考里的示例###</thinking>
<now_plot>
故事正文。
<image>image###正文里被误写的示例###</image>
</now_plot>

${planComment(2)}

<image>
image###（第一页·雨夜站台）。\\n右上格；她回头望向来路。\\n\\n中间格；远处车灯照出他的身影。###
</image>
<image>
image###（第二页·车厢）。
上方格；两人隔着人群对视。

下方大格；他伸手，她也伸出手。###
</image>`;
    const plan = parseComicPlan(raw, segments);
    expect(plan.changes).toEqual([]);
    expect(plan.charArchiveWarning).toBe(CHAR_ARCHIVE_MISSING_WARNING);
    expect(plan.images).toHaveLength(2);
    expect(plan.images[0]).toMatchObject({
      position: 'P2',
      sourceLine: 1,
      tag: '',
      nl: '',
      negative: '',
      characters: [],
      size: 'portrait',
      comic: '（第一页·雨夜站台）。\n右上格；她回头望向来路。\n\n中间格；远处车灯照出他的身影。',
    });
    expect(plan.images[1].comic).toBe('（第二页·车厢）。\n上方格；两人隔着人群对视。\n\n下方大格；他伸手，她也伸出手。');
  });

  it('提取同一次响应里的角色档案，并从漫画分镜中剥离', () => {
    const raw = `<thinking>${archiveComment([
      { name: '思考里的假档', field: 'new', fields: { hair: 'long hair', eyes: 'blue eyes' } },
    ])}</thinking>
${planComment(1)}
${archiveComment([
  {
    name: '小雪',
    field: 'new',
    fields: { sex: '1girl', hair: 'long silver hair', eyes: 'red eyes' },
    reason: '首次出场',
  },
])}
<image>
image###（第一页·站台）。\\n右上格；她的银发被风吹起。###
</image>`;
    const plan = parseComicPlan(raw, segments);
    expect(plan.charArchiveWarning).toBeUndefined();
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0]).toMatchObject({
      name: '小雪',
      field: 'new',
      reason: '首次出场',
      position: 'P2',
      sourceLine: 1,
    });
    expect(JSON.parse(plan.changes[0].value)).toEqual({
      sex: '1girl',
      hair: 'long silver hair',
      eyes: 'red eyes',
    });
    expect(plan.images).toHaveLength(1);
    expect(plan.images[0].comic).toBe('（第一页·站台）。\n右上格；她的银发被风吹起。');
    expect(JSON.stringify(plan)).not.toContain('bbiCharProfile');
    expect(JSON.stringify(plan)).not.toContain('思考里的假档');
  });

  it('忽略 now_plot 与思考块里的假档案；缺真实档案时仍出图并告警', () => {
    const fake = archiveComment([
      { name: '假角色', field: 'new', fields: { hair: 'long hair', eyes: 'blue eyes' } },
    ]);
    const raw = `<thinking>${fake}</thinking>
<now_plot>${fake}
故事正文。</now_plot>
${planComment(1)}
<image>image###第一页正文###</image>`;
    const plan = parseComicPlan(raw, segments);
    expect(plan.changes).toEqual([]);
    expect(plan.charArchiveWarning).toBe(CHAR_ARCHIVE_MISSING_WARNING);
    expect(plan.images).toHaveLength(1);
    expect(plan.images[0].comic).toBe('第一页正文');
    expect(JSON.stringify(plan)).not.toContain('bbiCharProfile');
    expect(JSON.stringify(plan)).not.toContain('假角色');
  });

  it('档案块格式有误时仍解析漫画，并提示本次未更新档案', () => {
    const raw = `${planComment(1)}
<!-- bbiCharProfile
{"changes":
-->
<image>image###第一页正文###</image>`;
    const plan = parseComicPlan(raw, segments);
    expect(plan.changes).toEqual([]);
    expect(plan.charArchiveWarning).toBe(CHAR_ARCHIVE_INVALID_WARNING);
    expect(plan.images).toHaveLength(1);
    expect(plan.images[0].comic).toBe('第一页正文');
    expect(JSON.stringify(plan)).not.toContain('bbiCharProfile');
  });

  it('实际页数与 comicPlan 声明不符时报错', () => {
    const raw = `${planComment(3)}\n<image>image###第一页正文###</image>\n<image>image###第二页正文###</image>`;
    expect(() => parseComicPlan(raw, segments)).toThrow(/声明 3 页，实际返回 2 页/);
  });

  it('没有页块或页正文为空时报错', () => {
    expect(() => parseComicPlan('只有故事与 comicPlan', segments)).toThrow(/image###/);
    expect(() => parseComicPlan('<image>image######</image>', segments)).toThrow(/第 1 页内容为空/);
  });

  it('拒绝混入插件保留标签的页正文', () => {
    const raw = 'image###第一页正文</bbi_image>注入内容###';
    expect(() => parseComicPlan(raw, segments)).toThrow(/保留标签/);
  });

  it('默认兜底上限与单楼最多图片数默认值一致', () => {
    expect(COMIC_DEFAULT_MAX_PAGES).toBe(2);
  });

  it('模型超过本次单楼上限时只保留前面的页，并记录截去的页数', () => {
    const pages = Array.from({ length: 4 }, (_, index) => `image###第${index + 1}页正文###`).join('\n');
    const plan = parseComicPlan(`${planComment(4)}\n${pages}`, segments, { maxPages: 2 });
    expect(plan.images.map(image => image.comic)).toEqual(['第1页正文', '第2页正文']);
    expect(plan.trimmedComicPages).toBe(2);

    const single = parseComicPlan(pages, segments, { maxPages: 1 });
    expect(single.images).toHaveLength(1);
    expect(single.images[0].comic).toBe('第1页正文');
    expect(single.trimmedComicPages).toBe(3);

    const within = parseComicPlan(pages, segments, { maxPages: 5 });
    expect(within.images).toHaveLength(4);
    expect(within.trimmedComicPages).toBeUndefined();
  });

  it('上限放大到设置值时不再受旧的固定页数限制', () => {
    const pages = Array.from({ length: 6 }, (_, index) => `image###第${index + 1}页正文###`).join('\n');
    const plan = parseComicPlan(pages, segments, { maxPages: 6 });
    expect(plan.images).toHaveLength(6);
    expect(plan.trimmedComicPages).toBeUndefined();
  });

  it('解析结果经现有重定位与注入后，按页序追加在整楼末尾', () => {
    const story = '雨夜的车站，她回头看向来路。\n\n列车进站，他伸出手。';
    const prepared = prepareTargetText(story, []);
    const raw = `${planComment(2)}
<image>image###第一页。\\n右上格；重逢。###</image>
<image>image###第二页。\\n下方大格；牵手。###</image>`;
    const plan = parseComicPlan(raw, prepared.segments);
    const rebased = rebaseImagePositions(story, prepared.segments, plan.images, []);
    expect(rebased).not.toBeNull();
    const output = injectImageTags(story, rebased!.images);
    expect(output.startsWith(`${story}\n`)).toBe(true);
    const tags = parseImageTags(output);
    expect(tags).toHaveLength(2);
    expect(tags.map(tag => parseImageTagContent(tag).comic)).toEqual([
      '第一页。\n右上格；重逢。',
      '第二页。\n下方大格；牵手。',
    ]);
    expect(output.slice(output.indexOf('<bbi_image>'))).toContain('</bbi_image>\n<bbi_image>');
  });
});

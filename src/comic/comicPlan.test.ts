import { describe, expect, it } from 'vitest';

import { prepareTargetText } from '@/autoTag/clean';
import { injectImageTags } from '@/autoTag/protocol';
import { rebaseImagePositions } from '@/autoTag/rebase';
import { COMIC_MAX_PAGES, parseComicPlan } from '@/comic/comicPlan';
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

  it('适配说明为画风前缀预留长度并保留 2000 字符上限', () => {
    const adapter = buildComicAdapter(120, 2000);
    expect(adapter).toContain('1880');
    expect(adapter).toContain('2000');
    expect(adapter).toContain('<now_plot>');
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

  it('页数超过单楼硬上限时报错', () => {
    const pages = Array.from({ length: COMIC_MAX_PAGES + 1 }, (_, index) => `image###第${index + 1}页正文###`).join('\n');
    expect(() => parseComicPlan(pages, segments)).toThrow(/超过单楼上限/);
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

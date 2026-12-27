import { describe, expect, it } from 'vitest';

import {
  CHAR_ARCHIVE_INVALID_WARNING,
  CHAR_ARCHIVE_MISSING_WARNING,
} from '@/autoTag/charArchive';
import type { TargetSegment } from '@/autoTag/clean';
import {
  flattenMossLayoutPrompts,
  mossLayoutOrientation,
  parseMossLayoutPlan,
} from '@/mossLayout/plan';

const segments: TargetSegment[] = [
  { id: 'P1', sourceLine: 3, text: '雨夜，她坐在窗边读一本旧书。' },
  { id: 'P2', sourceLine: 7, text: '灯光落在书页上，她抬头望向门口。' },
];

const SUMMARY = 'A girl reads an old book by a rainy window at night, framed as a medium shot.';
const CHARACTER_CAPTION =
  'A girl with long dark hair wearing a cream knit sweater sits on a wooden chair, holding a book open in her hands, soft lamplight on her face.';
const OBJECT_CAPTION =
  'A wooden table beside the window holds a small brass lamp that casts warm light across the book.';

function archiveComment(changes: unknown): string {
  return `<!-- bbiCharProfile\n${JSON.stringify({ changes })}\n-->`;
}

function layoutJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    summary: { canvas: 'single', caption: SUMMARY },
    items: [
      { label: 'character', caption: CHARACTER_CAPTION, bbox: [-260, -100, 260, 300] },
      { label: 'object', caption: OBJECT_CAPTION, bbox: [100, -200, 300, 200] },
    ],
    bbox_coord_space: 'abs_centralized',
    bbox_format: 'yxyx',
    ...overrides,
  });
}

function imageBlock(options: { anchor?: string; size?: string; prompts?: string } = {}): string {
  const anchor =
    options.anchor === undefined ? '灯光落在书页上，她抬头望向门口。' : options.anchor;
  return [
    '<image>',
    `<regex>${anchor}</regex>`,
    '<title_styled>[雨夜读书]</title_styled>',
    '<anima_tag_think>只做画面规划，不在这里输出完整图片集。</anima_tag_think>',
    `<size>${options.size ?? '1248x832'}</size>`,
    `<prompts>${options.prompts ?? layoutJson()}</prompts>`,
    '</image>',
  ].join('\n');
}

describe('Mosslayout 输出解析', () => {
  it('layout JSON 按 summary → items 顺序展平，只保留文字，不发送 bbox/label', () => {
    const raw = `<anima_tag_think>思考里可能出现 <image>示例</image> 也不该被当成结果。</anima_tag_think>\n<images>\n${imageBlock()}\n</images>`;
    const plan = parseMossLayoutPlan(raw, segments);
    expect(plan.changes).toEqual([]);
    expect(plan.charArchiveWarning).toBe(CHAR_ARCHIVE_MISSING_WARNING);
    expect(plan.images).toHaveLength(1);
    const image = plan.images[0];
    expect(image.position).toBe('P2');
    expect(image.sourceLine).toBe(7);
    expect(image.tag).toBe('');
    expect(image.negative).toBe('');
    expect(image.characters).toEqual([]);
    expect(image.size).toBe('landscape');
    expect(image.nl).toBe(`${SUMMARY} ${CHARACTER_CAPTION} ${OBJECT_CAPTION}`);
    expect(image.nl).not.toContain('bbox');
    expect(image.nl).not.toContain('"summary"');
    expect(image.nl).not.toContain('anima_tag_think');
  });

  it('提取 <images> 前的角色档案，不泄漏进 caption，位置按本楼最后一段', () => {
    const raw = `<anima_tag_think>${archiveComment([
      { name: '思考里的假档', field: 'new', fields: { hair: 'long hair', eyes: 'blue eyes' } },
    ])}</anima_tag_think>
${archiveComment([
  {
    name: '小雪',
    field: 'new',
    fields: { sex: '1girl', hair: 'long silver hair', eyes: 'red eyes' },
    reason: '首次出场',
  },
  {
    name: '小雪',
    field: 'hair',
    value: 'short silver hair',
    reason: '永久剪发',
  },
])}
<images>
${imageBlock()}
</images>`;
    const plan = parseMossLayoutPlan(raw, segments);
    expect(plan.charArchiveWarning).toBeUndefined();
    expect(plan.changes).toHaveLength(2);
    expect(plan.changes[0]).toMatchObject({
      name: '小雪',
      field: 'new',
      reason: '首次出场',
      position: 'P2',
      sourceLine: 7,
    });
    expect(JSON.parse(plan.changes[0].value)).toEqual({
      sex: '1girl',
      hair: 'long silver hair',
      eyes: 'red eyes',
    });
    expect(plan.changes[1]).toMatchObject({
      name: '小雪',
      field: 'hair',
      value: 'short silver hair',
      position: 'P2',
      sourceLine: 7,
    });
    expect(plan.images).toHaveLength(1);
    expect(plan.images[0].nl).toBe(`${SUMMARY} ${CHARACTER_CAPTION} ${OBJECT_CAPTION}`);
    expect(JSON.stringify(plan)).not.toContain('bbiCharProfile');
    expect(JSON.stringify(plan)).not.toContain('思考里的假档');
  });

  it('思考块里的示例档案不会被当成真实档案', () => {
    const raw = `<anima_tag_think>${archiveComment([
      { name: '假角色', field: 'new', fields: { hair: 'long hair', eyes: 'blue eyes' } },
    ])}</anima_tag_think>
<images>${imageBlock()}</images>`;
    const plan = parseMossLayoutPlan(raw, segments);
    expect(plan.changes).toEqual([]);
    expect(plan.charArchiveWarning).toBe(CHAR_ARCHIVE_MISSING_WARNING);
    expect(plan.images).toHaveLength(1);
    expect(plan.images[0].nl).toBe(`${SUMMARY} ${CHARACTER_CAPTION} ${OBJECT_CAPTION}`);
    expect(JSON.stringify(plan)).not.toContain('假角色');
  });

  it('档案块格式有误时仍返回图片，并提示本次未更新档案', () => {
    const raw = `<!-- bbiCharProfile
{"changes": "oops"}
-->
<images>${imageBlock()}</images>`;
    const plan = parseMossLayoutPlan(raw, segments);
    expect(plan.changes).toEqual([]);
    expect(plan.charArchiveWarning).toBe(CHAR_ARCHIVE_INVALID_WARNING);
    expect(plan.images).toHaveLength(1);
    expect(plan.images[0].nl).toBe(`${SUMMARY} ${CHARACTER_CAPTION} ${OBJECT_CAPTION}`);
    expect(JSON.stringify(plan)).not.toContain('bbiCharProfile');
  });

  it('方图 1024x1024 映射为 square，竖图 832x1248 映射为 portrait', () => {
    const raw = `<images>${imageBlock({ size: '1024x1024', prompts: '1girl, seated by a window, soft lamplight.' })}</images>`;
    const plan = parseMossLayoutPlan(raw, segments);
    expect(plan.images[0].size).toBe('square');
    expect(mossLayoutOrientation('832x1248')).toBe('portrait');
    expect(mossLayoutOrientation('1248x832')).toBe('landscape');
    expect(mossLayoutOrientation('1024x1024')).toBe('square');
    expect(mossLayoutOrientation('')).toBe('portrait');
  });

  it('后端降级成纯文本 <prompts> 时原样清洗接受', () => {
    const raw = `<images>${imageBlock({
      prompts: 'A girl in a cream sweater reads by a rainy window, warm lamplight. ',
    })}</images>`;
    const plan = parseMossLayoutPlan(raw, segments);
    expect(plan.images[0].nl).toBe(
      'A girl in a cream sweater reads by a rainy window, warm lamplight.',
    );
  });

  it('caption 里误入的调用块与输出标签会被剥掉', () => {
    const dirty =
      'A girl in a white dress, ${dress:summer}$ holding a book. $$upperBody:sfw$$ <sāfe&end>tail</sāfe&end>';
    const flat = flattenMossLayoutPrompts(layoutJson({
      summary: { caption: dirty },
      items: [],
    }));
    expect(flat.format).toBe('layout');
    expect(flat.text).not.toContain('$');
    expect(flat.text).not.toContain('sāfe');
    expect(flat.text).not.toContain('dress:summer');
    expect(flat.text).toContain('A girl in a white dress');
    expect(flat.text).toContain('holding a book');
  });

  it('残破的 layout JSON 判空；纯文本判 text', () => {
    expect(flattenMossLayoutPrompts('{"summary":{"caption":"A girl reading"},"items":[')).toEqual({
      text: '',
      format: 'empty',
    });
    expect(
      flattenMossLayoutPrompts('{ "summary" : {"caption":"x"}, "items": [,], "bbox": [ }').format,
    ).toBe('empty');
    expect(flattenMossLayoutPrompts('A quiet room with warm light.')).toEqual({
      text: 'A quiet room with warm light.',
      format: 'text',
    });
    expect(flattenMossLayoutPrompts('   ')).toEqual({ text: '', format: 'empty' });
  });

  it('锚点缺失/占位时按图片顺序回落到对应段落；maxImages 生效', () => {
    const raw = `<images>${imageBlock({ anchor: '挂载点文本' })}${imageBlock({ anchor: '' })}${imageBlock({ anchor: '原文' })}</images>`;
    const plan = parseMossLayoutPlan(raw, segments, { maxImages: 2 });
    expect(plan.images.map(image => image.position)).toEqual(['P1', 'P2']);
    expect(plan.images).toHaveLength(2);
  });

  it('锚点命中未占用段落时优先匹配，不抢前面的段', () => {
    const raw = `<images>${imageBlock({ anchor: '灯光落在书页上' })}${imageBlock({ anchor: '她坐在窗边读' })}</images>`;
    const plan = parseMossLayoutPlan(raw, segments);
    expect(plan.images.map(image => image.position)).toEqual(['P2', 'P1']);
  });

  it('跳过没有 prompts 或残破 JSON 的块；全不可用时报错', () => {
    const broken = imageBlock({ prompts: '{"summary":{"caption":"x"},"items":[' });
    const raw = `<images>${imageBlock({ prompts: '' })}${broken}${imageBlock({ prompts: 'A quiet reading room with warm lamp light.' })}</images>`;
    const plan = parseMossLayoutPlan(raw, segments, { maxImages: 10 });
    expect(plan.images).toHaveLength(1);
    expect(plan.images[0].nl).toBe('A quiet reading room with warm lamp light.');
    expect(() => parseMossLayoutPlan('<images></images>', segments)).toThrow(/图片集/);
    expect(() => parseMossLayoutPlan(`<images>${broken}</images>`, segments)).toThrow(/画面描述/);
  });
});

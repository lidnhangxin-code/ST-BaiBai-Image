import { describe, expect, it } from 'vitest';

import {
  CHAR_ARCHIVE_INVALID_WARNING,
  CHAR_ARCHIVE_MISSING_WARNING,
  CHARACTER_ARCHIVE_PROMPT,
  extractCharacterArchive,
} from '@/autoTag/charArchive';
import type { TargetSegment } from '@/autoTag/clean';

const segments: TargetSegment[] = [
  { id: 'P1', sourceLine: 0, text: '她推门进来。' },
  { id: 'P2', sourceLine: 4, text: '两人相视一笑。' },
  { id: 'P3', sourceLine: 8, text: '夜色渐深。' },
];

function archiveComment(changes: unknown): string {
  return `<!-- bbiCharProfile\n${JSON.stringify({ changes })}\n-->`;
}

describe('特殊模式角色档案块', () => {
  it('档案契约把体型与胸型列为新建档必填字段', () => {
    expect(CHARACTER_ARCHIVE_PROMPT).toContain('"body":"petite, small breasts"');
    expect(CHARACTER_ARCHIVE_PROMPT).toContain('body 必须同时写明稳定体型与胸型');
    expect(CHARACTER_ARCHIVE_PROMPT).toContain('flat chest / small breasts / medium breasts / large breasts');
    expect(CHARACTER_ARCHIVE_PROMPT).toContain('否则无法锁定后续每页身材');
  });

  it('提取新角色与永久变化并从文本剥离，位置统一落到本楼最后一段', () => {
    const raw = [
      '正文开始。',
      '<!-- bbiCharProfile',
      JSON.stringify({
        changes: [
          {
            name: '小雪',
            field: 'new',
            fields: { sex: '1girl', hair: 'long silver hair', eyes: 'red eyes' },
            position: 'P1',
            reason: '首次出场',
          },
          {
            name: '小雪',
            field: 'hair',
            value: 'short silver hair',
            position: 'P2',
            reason: '永久剪发',
          },
        ],
      }),
      '-->',
      '<image>画面正文</image>',
    ].join('\n');

    const result = extractCharacterArchive(raw, segments);
    expect(result.warning).toBeUndefined();
    expect(result.text).toContain('正文开始。');
    expect(result.text).toContain('<image>画面正文</image>');
    expect(result.text).not.toContain('bbiCharProfile');
    expect(result.changes).toHaveLength(2);
    expect(result.changes[0]).toMatchObject({
      name: '小雪',
      field: 'new',
      reason: '首次出场',
      position: 'P3',
      sourceLine: 8,
    });
    expect(JSON.parse(result.changes[0].value)).toEqual({
      sex: '1girl',
      hair: 'long silver hair',
      eyes: 'red eyes',
    });
    expect(result.changes[1]).toMatchObject({
      name: '小雪',
      field: 'hair',
      value: 'short silver hair',
      reason: '永久剪发',
      position: 'P3',
      sourceLine: 8,
    });
  });

  it('空 changes 合法且不告警', () => {
    const result = extractCharacterArchive(`正文\n${archiveComment([])}\n画面`, segments);
    expect(result.changes).toEqual([]);
    expect(result.warning).toBeUndefined();
    expect(result.text).not.toContain('bbiCharProfile');
  });

  it('缺失档案块时告警，原文保持不变', () => {
    const raw = '没有档案块的响应';
    expect(extractCharacterArchive(raw, segments)).toEqual({
      text: raw,
      changes: [],
      warning: CHAR_ARCHIVE_MISSING_WARNING,
    });
  });

  it('坏 JSON 或 changes 不是数组时告警，但仍剥离坏块让画面继续解析', () => {
    const brokenJson = '<!-- bbiCharProfile\n{"changes":[\n-->\n<image>画面</image>';
    const broken = extractCharacterArchive(brokenJson, segments);
    expect(broken.warning).toBe(CHAR_ARCHIVE_INVALID_WARNING);
    expect(broken.changes).toEqual([]);
    expect(broken.text).toContain('<image>画面</image>');
    expect(broken.text).not.toContain('bbiCharProfile');

    const notArray = extractCharacterArchive(archiveComment({ nope: true }), segments);
    expect(notArray.warning).toBe(CHAR_ARCHIVE_INVALID_WARNING);
    expect(notArray.changes).toEqual([]);
  });

  it('单条坏档案只丢该条，其他合法建档与永久变化保留', () => {
    const raw = archiveComment([
      { name: '缺瞳色', field: 'new', fields: { hair: 'short hair' } },
      'junk',
      { name: '字段非法', field: 'bogus', value: 'x' },
      {
        name: '好角色',
        field: 'new',
        fields: { hair: 'long black hair', eyes: 'blue eyes', bogus: 'drop' },
        reason: '首次出场',
      },
      { name: '旧角色', field: 'eyes', value: 'green eyes', reason: '永久瞳色变化' },
    ]);

    const result = extractCharacterArchive(raw, segments);
    expect(result.warning).toBeUndefined();
    expect(result.changes).toHaveLength(2);
    expect(result.changes[0]).toMatchObject({
      name: '好角色',
      field: 'new',
      position: 'P3',
      sourceLine: 8,
    });
    expect(JSON.parse(result.changes[0].value)).toEqual({
      hair: 'long black hair',
      eyes: 'blue eyes',
    });
    expect(result.changes[1]).toMatchObject({
      name: '旧角色',
      field: 'eyes',
      value: 'green eyes',
      position: 'P3',
      sourceLine: 8,
    });
  });

  it('模型带代码围栏或多个档案块时取最后一个合法块', () => {
    const raw = [
      archiveComment([{ name: '旧块', field: 'hair', value: 'old hair' }]),
      '<!-- bbiCharProfile',
      '```json',
      JSON.stringify({ changes: [{ name: '新块', field: 'hair', value: 'new hair' }] }),
      '```',
      '-->',
    ].join('\n');
    const result = extractCharacterArchive(raw, segments);
    expect(result.warning).toBeUndefined();
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0]).toMatchObject({ name: '新块', value: 'new hair' });
    expect(result.text).not.toContain('bbiCharProfile');
    expect(result.text).not.toContain('旧块');
  });
});

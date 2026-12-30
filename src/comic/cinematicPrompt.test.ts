import { describe, expect, it } from 'vitest';

import { CHARACTER_ARCHIVE_PROMPT } from '@/autoTag/charArchive';
import { prepareTargetText } from '@/autoTag/clean';
import type { STContext } from '@/st/context';
import {
  buildCinematicComicAdapter,
  buildComicAdapter,
  buildComicMessages,
  comicPromptEntries,
} from '@/comic/prompt';
import { COMIC_PROMPT_SCHEMES, normalizeComicPromptScheme } from '@/comic/scheme';

describe('漫画提示词方案', () => {
  it('提供两套方案，旧值/未知值回落动态多页 v3', () => {
    expect(COMIC_PROMPT_SCHEMES.map(item => item.value)).toEqual(['dynamic', 'cinematic']);
    expect(COMIC_PROMPT_SCHEMES.map(item => item.label)).toEqual(['动态多页 v3', '全彩映画 V8']);
    expect(normalizeComicPromptScheme(undefined)).toBe('dynamic');
    expect(normalizeComicPromptScheme('dynamic')).toBe('dynamic');
    expect(normalizeComicPromptScheme('cinematic')).toBe('cinematic');
    expect(normalizeComicPromptScheme('unknown')).toBe('dynamic');
  });
});

describe('全彩映画 V8 漫画净版', () => {
  const entries = comicPromptEntries('cinematic');
  const allText = entries.map(entry => entry.content).join('\n');

  it('载入五条 V8 适配规则，按顺序且不含动态多页 v3 的固定拆页规则', () => {
    expect(entries).toHaveLength(5);
    expect(entries.map(entry => entry.order)).toEqual([1000, 1001, 1002, 1003, 1004]);
    expect(entries.map(entry => entry.comment)).toEqual([
      '全彩映画总则',
      '电影镜头与多格分镜',
      '五层复合微表情与高密度细节',
      '连贯性、服装演进与画面文字',
      '成稿前自检',
    ]);
    expect(entries.map(entry => entry.comment)).not.toContain('出图总则');
    expect(allText).not.toContain('每 250–350 字正文拆成 1 页');
  });

  it('保留成人向高张力、全彩电影分镜与高密度细节取向', () => {
    for (const token of [
      'NSFW',
      '情欲高峰',
      '成人向高潮页',
      '全彩多格漫画',
      '一大两小',
      '五层复合微表情',
      '三角高光',
      '服装与身体细节',
      '写接触与力量方向',
      '写动作造成的形变',
      '冷暖轮廓光',
      '服饰与身体状态跟着剧情逐格演进',
    ]) {
      expect(allText).toContain(token);
    }
  });

  it('已移除固定五图、海报、JSON 坐标、调用块与预设变量', () => {
    for (const token of [
      'bbox',
      'layout JSON',
      'multi_panel',
      'summary.caption',
      '<prompts>',
      '<images>',
      '<image>',
      'image###',
      'comicPlan',
      '{{roll',
      '{@setvar',
      '{@getvar',
      '$宏块',
      '固定五图',
      '海报',
      '<safe>',
      '防截断',
    ]) {
      expect(allText).not.toContain(token);
    }
  });
});

describe('全彩映画 V8 适配说明', () => {
  it('预留画风前缀预算，并写明字符上限与本次页数上限', () => {
    const adapter = buildCinematicComicAdapter(150, 2000, 3);
    expect(adapter).toContain('【柏宝绘 · 全彩映画 V8 漫画适配说明】');
    expect(adapter).toContain('1850');
    expect(adapter).toContain('2000');
    expect(adapter).toContain('每页正文最多 1850 字符');
    expect(adapter).toContain('最多只出 3 页漫画');
    expect(buildCinematicComicAdapter(0, 2000, 0)).toContain('最多只出 2 页漫画');
  });

  it('沿用成人向与剧情高光选页偏好，并保留上限而非凑数', () => {
    const adapter = buildCinematicComicAdapter(0, 2000);
    for (const token of [
      'NSFW',
      '暧昧挑逗',
      '亲密接触',
      '情欲高潮',
      '关键冲突',
      '情绪爆发',
      '通常一页即可',
      '上限是天花板',
      '只保留排在前面的页',
    ]) {
      expect(adapter).toContain(token);
    }
  });

  it('统一为 comicPlan 与 image### 多格页，停用海报、固定五图与 layout JSON', () => {
    const adapter = buildCinematicComicAdapter(0, 2000);
    for (const token of [
      '`<!-- comicPlan ... -->`',
      '`<!-- bbiCharProfile ... -->`',
      '`<image>image###……###</image>`',
      '每一页是一张完整的全彩整页多格漫画',
      '前两张海报',
      '五张固定图',
      'bbox',
      'layout JSON',
      '全部停用',
      '不生成海报或封面',
      '英文 caption',
    ]) {
      expect(adapter).toContain(token);
    }
  });

  it('追加角色外貌体型锁定与角色档案契约', () => {
    const adapter = buildCinematicComicAdapter(120, 2000);
    expect(adapter).toContain('【角色固定外貌与体型锁定（优先于上方漫画规则）】');
    expect(adapter).toContain('body=flat chest');
    expect(adapter).toContain('平胸');
    expect(adapter).toContain('严禁把平胸、小胸改写成丰满、大胸、巨乳');
    expect(adapter).toContain(CHARACTER_ARCHIVE_PROMPT);
    expect(adapter).toContain('bbiCharProfile');
    expect(adapter.indexOf('【角色固定外貌与体型锁定')).toBeLessThan(
      adapter.indexOf(CHARACTER_ARCHIVE_PROMPT),
    );
  });
});

describe('两套漫画消息互不串用', () => {
  const context = {
    chat: [
      {
        name: 'Char',
        is_user: false,
        is_system: false,
        mes: '雨夜，她在窗边回头，衣角还带着雨水。',
      },
    ],
    name1: 'User',
    name2: 'Char',
  } as unknown as STContext;
  const prepared = prepareTargetText('雨夜，她在窗边回头，衣角还带着雨水。', []);
  const library = '【角色固定外貌库】\n小雪：银发红瞳';

  it('动态多页 v3：保持原适配说明与七条规则', () => {
    const dynamicMessages = buildComicMessages(context, 0, prepared, library, 120, 2000, 2, 'dynamic');
    const dynamicText = dynamicMessages.map(message => message.content).join('\n');
    expect(dynamicText).toContain('【柏宝绘 · 漫画模式适配说明】');
    expect(dynamicText).toContain('<出图总则>');
    expect(dynamicText).toContain('每 250–350 字正文拆成 1 页');
    expect(dynamicText).not.toContain('全彩映画 V8 漫画适配说明');
    expect(dynamicText).not.toContain('<全彩映画总则>');
  });

  it('全彩映画 V8：只注入 V8 规则与适配说明，角色库和正文照常带入', () => {
    const cinematicMessages = buildComicMessages(context, 0, prepared, library, 120, 2000, 2, 'cinematic');
    const systemText = cinematicMessages
      .filter(message => message.role === 'system')
      .map(message => message.content)
      .join('\n');
    const finalMessage = cinematicMessages.at(-1);
    expect(finalMessage?.role).toBe('user');
    expect(finalMessage?.content).toContain('--- 待改编正文｜assistant（Char） ---');
    expect(finalMessage?.content).toContain('雨夜，她在窗边回头，衣角还带着雨水。');
    expect(systemText).toContain('<全彩映画总则>');
    expect(systemText).toContain('【柏宝绘 · 全彩映画 V8 漫画适配说明】');
    expect(systemText).not.toContain('<出图总则>');
    expect(systemText).not.toContain('动态多页 v3');
    for (const content of cinematicMessages.filter(message => message.role === 'system').map(message => message.content)) {
      if (content.includes('【柏宝绘 · 全彩映画 V8 漫画适配说明】')) {
        expect(content).toContain('最多只出 2 页漫画');
        expect(content).toContain('1880');
      }
    }
  });

  it('缺省方案仍走动态多页 v3，和显式 dynamic 完全一致', () => {
    const omitted = buildComicMessages(context, 0, prepared, library, 120, 2000, 2);
    const explicit = buildComicMessages(context, 0, prepared, library, 120, 2000, 2, 'dynamic');
    expect(omitted).toEqual(explicit);
    expect(buildComicAdapter(120, 2000)).toContain('【柏宝绘 · 漫画模式适配说明】');
  });
});

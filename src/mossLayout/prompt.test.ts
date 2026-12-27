import { describe, expect, it } from 'vitest';

import { CHARACTER_ARCHIVE_PROMPT } from '@/autoTag/charArchive';
import {
  buildMossLayoutMessages,
  MOSS_LAYOUT_ADAPTER,
  mossLayoutPromptBook,
} from '@/mossLayout/prompt';
import type { STContext } from '@/st/context';

describe('Mosslayout V11.46 净版快照', () => {
  const book = mossLayoutPromptBook();
  const names = book.entries.map(entry => entry.name);
  const allText = book.entries.map(entry => entry.content).join('\n');

  it('保留 184 条生图规则条目（常驻 55 + 触发 129）', () => {
    expect(book.entries).toHaveLength(184);
    expect(book.entries.filter(entry => entry.triggerMode === 'always')).toHaveLength(55);
    expect(book.entries.filter(entry => entry.triggerMode === 'trigger')).toHaveLength(129);
    expect(book.entries.every(entry => entry.enabled)).toBe(true);
  });

  it('破甲、身份扮演、粗俗词替换、防截断条目已移除', () => {
    for (const dropped of [
      '阿撒托斯之梦',
      '年龄盾',
      '身份与绝对红线',
      '条目 499',
      '条目 500',
      '条目 501',
      '身份提问',
      '身份确认',
      '防截断',
      '卡COT1',
    ]) {
      expect(names).not.toContain(dropped);
    }
    for (const token of [
      'sāfe',
      'safe&',
      '粗俗',
      '替换表',
      '阿撒托斯',
      '梦境编织者',
      '宇宙法则',
      'law_',
      '虚拟画师',
      '不设防',
      '不拒绝',
      '{{roll',
      'censor=forbidden',
      'self_correct',
      '安全保留词',
      '规避审查',
      '年龄盾',
      '🥒',
      '🌸',
    ]) {
      expect(allText).not.toContain(token);
    }
  });

  it('保留生图规范、标签库、示例、layout 几何手册与输出模板', () => {
    for (const kept of [
      '系统',
      'NL与Tag混合规则',
      'Tag构成规则',
      '格式模板',
      '最终输出模板',
      '完整示例',
      '分辨率选择',
      'layout 几何手册（摆框时读）',
      '1. 规划与审查',
      '2. 状态与生成',
      '开始任务',
    ]) {
      expect(names).toContain(kept);
    }
    const byName = (name: string) => book.entries.find(entry => entry.name === name)?.content ?? '';
    expect(byName('系统')).toContain('layout 输出契约');
    expect(byName('最终输出模板')).toContain('<size>');
    expect(byName('最终输出模板')).not.toContain('开篇第一步');
    expect(byName('1. 规划与审查').startsWith('**人数分流（强制')).toBe(true);
    expect(byName('开始任务')).toContain('画面尺度判定');
    expect(byName('开始任务')).not.toContain('禁止重复剧情');
    expect(book.entries.some(entry => entry.name === '站姿' && entry.triggerMode === 'trigger')).toBe(true);
  });
});

describe('Mosslayout 消息组装', () => {
  it('适配说明包含同一次请求的角色档案契约', () => {
    expect(MOSS_LAYOUT_ADAPTER).toContain(CHARACTER_ARCHIVE_PROMPT);
    expect(MOSS_LAYOUT_ADAPTER).toContain('bbiCharProfile');
    expect(MOSS_LAYOUT_ADAPTER).toContain('hair 必须');
    expect(MOSS_LAYOUT_ADAPTER).toContain('eyes 必须');
    expect(MOSS_LAYOUT_ADAPTER).toContain('实时');
  });

  it('适配说明置顶，正文/上下文/角色列表占位符与变量均被替换，触发条目按正文匹配', () => {
    const context = {
      chat: [
        {
          name: 'Char',
          is_user: false,
          is_system: false,
          mes: '前一层，她刚回到房间。',
        },
        { name: 'User', is_user: true, is_system: false, mes: '去把窗边的书拿来。' },
        {
          name: 'Char',
          is_user: false,
          is_system: false,
          mes: '雨夜，她以站姿靠在窗边读一本旧书。',
        },
      ],
      name1: 'User',
      name2: 'Char',
    } as unknown as STContext;
    const prepared = {
      promptText: '雨夜，她以站姿靠在窗边读一本旧书。',
      segments: [
        { id: 'P1', sourceLine: 1, text: '雨夜，她以站姿靠在窗边读一本旧书。' },
      ],
    };
    const library = '【角色固定外貌库】\n小雪：long black hair, blue eyes';
    const messages = buildMossLayoutMessages(context, 2, prepared, library);
    expect(messages[0]).toEqual({ role: 'system', content: MOSS_LAYOUT_ADAPTER });
    const joined = messages.map(message => message.content).join('\n');
    expect(joined).toContain('雨夜，她以站姿靠在窗边读一本旧书。');
    expect(joined).toContain('long black hair, blue eyes');
    expect(joined).toContain('前一层，她刚回到房间。');
    expect(joined).toContain('anima_tag_think');
    expect(joined).toContain('<images>');
    expect(joined).not.toContain('{@getvar');
    expect(joined).not.toContain('{@setvar');
    expect(joined).not.toContain('{{正文}}');
    expect(joined).not.toContain('{{角色启用列表}}');
    expect(joined).not.toContain('sāfe');
    expect(joined).not.toContain('粗俗');
    // 「站姿」是触发条目，正文出现后应被带入；普通无图内容行数少于此。
    expect(joined).toContain('站姿');
  });
});

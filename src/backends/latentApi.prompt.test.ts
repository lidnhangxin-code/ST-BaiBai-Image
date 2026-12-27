import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  generateLatentApiImage,
  LATENT_API_MODEL,
  latentApiPrompt,
  latentComicPrompt,
} from '@/backends/latentApi';
import { LATENT_API_ART_STYLES, type LatentApiSettings } from '@/state/settings';

describe('Latent 原生 API（MOSS-Image）提示词组装', () => {
  const anime = LATENT_API_ART_STYLES[0].prefix;

  it('模型名与提示词上限跟随最新接口文档', () => {
    expect(LATENT_API_MODEL).toBe('MOSS-Image');
  });

  it('画风句开头 + 中文自然语言主体 + 去重后的英文标签补充,不再出现 Anima 包装', () => {
    const prompt = latentApiPrompt(
      { positivePrefix: anime },
      {
        prompt: 'nsfw, 1girl, solo, classroom, sunset, 1girl',
        nl: '一位银发女孩坐在窗边，侧身回望。',
        characters: [
          {
            name: '小雪',
            tag: 'girl, 小雪 (original), long silver hair, red eyes, source#leaning forward, red eyes',
            nl: '',
          },
        ],
      },
    );
    expect(prompt.startsWith(anime)).toBe(true);
    expect(prompt).toContain('一位银发女孩坐在窗边，侧身回望。');
    expect(prompt).toContain('nsfw, 1girl, solo, classroom, sunset');
    expect(prompt).toContain('girl, 小雪 (original), long silver hair, red eyes, leaning forward');
    expect(prompt).not.toContain('Scene:');
    expect(prompt).not.toContain('Char1:');
    expect(prompt).not.toContain('Description:');
    expect(prompt).not.toContain('source#');
    expect(prompt.match(/red eyes/gi)).toHaveLength(1);
    expect(prompt.match(/1girl/gi)).toHaveLength(1);
  });

  it('画风句已有句末标点时不重复追加', () => {
    const prompt = latentApiPrompt(
      { positivePrefix: '日系动画插画风格，带有彩色线稿与分层赛璐璐阴影。' },
      { prompt: 'nsfw, 1girl', nl: '一位女孩站在窗边。', characters: [] },
    );
    expect(prompt.startsWith('日系动画插画风格，带有彩色线稿与分层赛璐璐阴影。一位女孩站在窗边。')).toBe(true);
    expect(prompt).not.toContain('。。');
  });

  it('关闭自然语言时输出画风句 + 标签串', () => {
    const prompt = latentApiPrompt(
      { positivePrefix: anime.replace(/。$/, '') },
      { prompt: 'nsfw, 1girl', nl: '', characters: [] },
    );
    expect(prompt).toBe(`${anime} nsfw, 1girl`);
  });

  it('旧数据带角色 nl 时接在 Base nl 后面', () => {
    const prompt = latentApiPrompt(
      { positivePrefix: anime },
      {
        prompt: 'nsfw, 1girl',
        nl: '一位女孩坐在床边。',
        characters: [{ name: '小雪', tag: 'girl, white dress', nl: 'She looks back over her shoulder.' }],
      },
    );
    expect(prompt).toContain('一位女孩坐在床边。 She looks back over her shoulder.');
  });

  it('自定义画风句原样作为前缀；空前缀时直接输出画面内容', () => {
    const custom = '水彩手绘质感，柔和晕染与细腻铅笔线稿。';
    const withCustom = latentApiPrompt(
      { positivePrefix: custom },
      { prompt: 'general, 1girl', nl: '一位女孩站在窗边。', characters: [] },
    );
    expect(withCustom.startsWith(custom)).toBe(true);
    expect(withCustom).toContain('一位女孩站在窗边。');
    expect(withCustom).toContain('general, 1girl');

    const withoutPrefix = latentApiPrompt(
      { positivePrefix: '' },
      { prompt: 'general, 1girl', nl: '一位女孩站在窗边。', characters: [] },
    );
    expect(withoutPrefix).toBe('一位女孩站在窗边。 general, 1girl');
  });

  it('漫画页：画风前缀 + 整页分镜原文，保留换行、逗号与重复短句', () => {
    const page = '（第一页·雨夜站台）。\n右上格；她回头，他伸手。\n\n中间格；她回头，他伸手。';
    const prompt = latentComicPrompt({ positivePrefix: '日系漫画插画风格' }, page);
    expect(prompt).toBe(`日系漫画插画风格。${page}`);
    expect(prompt).toContain('\n\n中间格');
    expect(prompt.match(/她回头，他伸手。/g)).toHaveLength(2);
  });

  it('漫画页：空前缀时原样输出正文', () => {
    expect(latentComicPrompt({ positivePrefix: '   ' }, '  第一页。\n下方大格；收尾。  ')).toBe('第一页。\n下方大格；收尾。');
  });
});

describe('Latent 普通生图提示词校验', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const conn = {
    url: 'https://latent.moe',
    key: 'test-key',
    positivePrefix: LATENT_API_ART_STYLES[0].prefix,
    negativePrompt: '',
    steps: 20,
    sampler: 'euler',
    scheduler: 'karras',
  } as unknown as LatentApiSettings;

  it('Mosslayout 仅有 nl（tag 为空）时仍能组装正向提示词并正常排队', async () => {
    const caption = 'A girl with long dark hair reads an old book by a rainy window.';
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-image');
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/generate') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            id: 'job-1',
            status: 'succeeded',
            artworkId: 'art-1',
            width: 832,
            height: 1248,
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/media/art-1')) {
        return new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const output = await generateLatentApiImage(conn, {
      prompt: '',
      nl: caption,
      characters: [],
      seed: 123,
      size: 'portrait',
    });

    const expectedPrompt = latentApiPrompt(
      { positivePrefix: conn.positivePrefix },
      { prompt: '', nl: caption, characters: [] },
    );
    expect(output.prompt).toBe(expectedPrompt);
    expect(output.prompt).toContain(caption);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { prompt: string };
    expect(body.prompt).toBe(expectedPrompt);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    output.result.revoke();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-image');
  });

  it('prompt、nl、角色描述与漫画正文全为空时仍报正向提示词为空', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      generateLatentApiImage(conn, {
        prompt: '   ',
        nl: '  ',
        characters: [],
        seed: 1,
        size: 'portrait',
      }),
    ).rejects.toThrow('正向提示词不能为空');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

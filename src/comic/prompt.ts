import type { ChatMsg } from '@/api/client';
import { CHARACTER_ARCHIVE_PROMPT } from '@/autoTag/charArchive';
import type { PreparedTargetText } from '@/autoTag/clean';
import {
  buildCharCardSystem,
  buildPersonaSystem,
  fetchCharCard,
  fetchUserPersona,
} from '@/autoTag/context';
import { roleLabel } from '@/autoTag/prompt';
import type { STContext } from '@/st/context';

import type { ComicPromptScheme } from './scheme';
import rawPromptBook from './prompts/moss-dynamic-pages-v3.json?raw';
import rawCinematicPromptBook from './prompts/moss-cinematic-v8.json?raw';

export const COMIC_PROMPT_FILE = 'MOSS中文-动态多页版-v3（画风由智绘姬控制）.json';
export const COMIC_CINEMATIC_PROMPT_FILE = 'MOSS坐标_全彩映画_V8.json';

export interface ComicPromptEntry {
  order: number;
  comment: string;
  content: string;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * 读取酒馆世界书格式的漫画提示词文件，按 order 升序保留启用的条目。
 * 文件里的条目全部是常驻 system 规则，不按关键词触发。
 */
export function parseComicPromptBook(raw: unknown, fallbackName = COMIC_PROMPT_FILE): ComicPromptEntry[] {
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(`${fallbackName} 不是有效的 JSON 提示词文件`);
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`${fallbackName} 缺少 entries`);
  }
  const root = data as Record<string, unknown>;
  const container = root.entries ?? (root.data && typeof root.data === 'object'
    ? (root.data as Record<string, unknown>).entries
    : undefined);
  const rawEntries = Array.isArray(container)
    ? container
    : container && typeof container === 'object'
      ? Object.values(container as Record<string, unknown>)
      : null;
  if (!rawEntries) throw new Error(`${fallbackName} 缺少 entries`);
  const entries: Array<ComicPromptEntry & { index: number }> = [];
  rawEntries.forEach((value, index) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const entry = value as Record<string, unknown>;
    if (entry.disable === true || entry.enabled === false) return;
    const content = textOf(entry.content).trim();
    if (!content) return;
    const order = typeof entry.order === 'number' && Number.isFinite(entry.order) ? entry.order : index;
    entries.push({ order, comment: textOf(entry.comment).trim(), content, index });
  });
  entries.sort((left, right) => left.order - right.order || left.index - right.index);
  if (!entries.length) throw new Error(`${fallbackName} 没有可用的提示词条目`);
  return entries.map(({ index: _index, ...entry }) => entry);
}

const builtinPromptEntries: Record<ComicPromptScheme, readonly ComicPromptEntry[]> = {
  dynamic: parseComicPromptBook(rawPromptBook),
  cinematic: parseComicPromptBook(rawCinematicPromptBook, COMIC_CINEMATIC_PROMPT_FILE),
};
const EMPTY_LIBRARY = '（当前角色库为空）';

export function comicPromptEntries(scheme: ComicPromptScheme = 'dynamic'): readonly ComicPromptEntry[] {
  return builtinPromptEntries[scheme] ?? builtinPromptEntries.dynamic;
}

/** 把文件里的插件占位符换成当前角色库；两个通用列表按约定置空。 */
export function renderComicPromptEntry(entry: ComicPromptEntry, libraryText?: string | null): string {
  const library = libraryText?.trim() || EMPTY_LIBRARY;
  return entry.content
    .split('{{角色启用列表}}')
    .join(library)
    .split('{{通用角色启用列表}}')
    .join('')
    .split('{{通用服装启用列表}}')
    .join('')
    .trim();
}

const COMIC_BODY_LOCK_PROMPT = `【角色固定外貌与体型锁定（优先于上方漫画规则）】
1. 每一页正文会单独作为该页完整的生图提示词发给生图模型；生图模型看不到本说明、角色库、角色卡、世界书或前后页。因此每页正文必须自包含本页全部出场人物的固定外貌：即使本页只用“她/他”指代、即使上一页已经写过，也要在本页该角色第一次出现的格子里重新写全，至少包含发色、瞳色、体型与胸型。
2. 已建档角色的固定外貌以当前【角色固定外貌库】为最高优先级来源，优先于角色卡、世界书旧设定和通用示例；上方“以世界书的外貌为准”的条款仅适用于角色库未记录的字段，只有本楼正文明确写出永久变化时才允许改对应项。
3. 【角色固定外貌库】的体型（body）字段有值时，每一页该角色第一次出现的格子里，必须把体型与胸型写成明确的固定外貌描述，与发色、瞳色一起逐页复写。例如 body=flat chest 写成“胸部平坦、平胸”，body=small breasts 写成“小胸、胸部小巧”，body=petite 写成“身材娇小纤细”；程度必须与字段逐项一致。
4. 严禁把平胸、小胸改写成丰满、大胸、巨乳、曲线火辣或默认成人身材；严禁因为通用规则提到“乳房”等词，就替该角色补出与体型字段冲突的胸围。通用词只描述剧情动作，不决定角色默认胸型。
5. 体型字段为空时，结合正文、角色卡、世界书明确其稳定体型与胸型，在本次角色档案的 body 字段补写，再按上述要求写进分镜。`;

export function buildComicAdapter(prefixLength: number, maxChars: number, maxPages = 2): string {
  const budget = Math.max(1, Math.floor(maxChars - Math.max(0, prefixLength)));
  const pages = Math.max(1, Math.floor(Number(maxPages) || 2));
  return [
    '【柏宝绘 · 漫画模式适配说明】',
    '本次是独立的一次漫画提示词生成请求，不是续写聊天。下方【待改编正文】已经写完，请把它当作本轮正文，直接按上面的漫画规则为它产出画面。',
    '输出顺序为 `<!-- comicPlan ... -->` 注释、`<!-- bbiCharProfile ... -->` 角色档案注释，以及紧随其后的 `<image>image###……###</image>` 块。`now_plot` 里的故事已经由用户给出，不要续写、改写、润色或复述正文，也不要输出 `<now_plot>`、思考块或任何额外说明。',
    '每一页是一张完整的整页多格漫画，不是单幅插画；一页对应一个 `image###…###` 块。分镜之间输出实际换行，不要输出字面的反斜杠加 n。',
    `【本次页数与选页偏好】本楼最多只出 ${pages} 页漫画，页数上限来自用户的「单楼最多图片数」；本适配说明优先于前面文件里按字数拆页、长章节 5–8 页或凑满页数的要求。只挑最值得画成整页的重点瞬间，上限是天花板，不是必须写满的指标。`,
    '优先选 NSFW、暧昧挑逗、亲密接触、情欲高潮等成人向高张力画面；其次选关键冲突、情绪爆发、重要转折、强烈视觉冲击等剧情高光。日常寒暄、普通过渡、重复描写、纯心理活动、缺少画面价值的过场直接省略。通常一页即可；只有正文确实存在多个彼此独立、都值得单独成页的高光时才用多页，不要为了凑数拆页或重复同一画面。',
    '多页时按剧情先后输出，页面之间内容不要重复。即使正文很长，也只在最有冲击力的重点里精选，最终 comicPlan 声明的总页数与实际 image### 块数必须一致，并且不超过本次上限；如果模型仍返回超过上限的页数，插件只保留排在前面的页。',
    '画风由出图渠道统一注入的前缀控制，页正文照文件规则书写。每页正文与画风前缀合计必须控制在 ' + maxChars + ' 字符以内；当前画风前缀占 ' + Math.max(0, Math.floor(prefixLength)) + ' 字符，每页正文最多 ' + budget + ' 字符。',
    COMIC_BODY_LOCK_PROMPT,
    CHARACTER_ARCHIVE_PROMPT,
  ].join('\n');
}

export function buildCinematicComicAdapter(prefixLength: number, maxChars: number, maxPages = 2): string {
  const budget = Math.max(1, Math.floor(maxChars - Math.max(0, prefixLength)));
  const pages = Math.max(1, Math.floor(Number(maxPages) || 2));
  return [
    '【柏宝绘 · 全彩映画 V8 漫画适配说明】',
    '本次是独立的一次漫画提示词生成请求，不是续写聊天。下方【待改编正文】已经写完，请把它当作本轮正文，直接按上面的全彩映画 V8 规则为它产出画面。',
    '只输出 `<!-- comicPlan ... -->` 注释、紧随其后的 `<!-- bbiCharProfile ... -->` 角色档案注释，以及逐页的 `<image>image###……###</image>` 块。不要输出 `<now_plot>`、思考块、解释或复述正文。',
    'V8 原预设的五张固定图、前两张海报、海报文案排版、图片序号分工、`<images>`/`<prompts>`/layout JSON、bbox、坐标、`<regex>` 锚点与 `$...$` 调用块全部停用。这里不生成海报或封面，不输出 JSON、英文 caption 或字段名；只把 V8 的镜头语言、分镜、微表情、材质受力与全彩光影融进中文漫画正文。',
    '每一页是一张完整的全彩整页多格漫画，不是单幅插画或角色立绘；一页对应一个 `image###…###` 块。分镜之间输出实际换行，不要输出字面的反斜杠加 n。',
    `【本次页数与选页偏好】本楼最多只出 ${pages} 页漫画，页数上限来自用户的「单楼最多图片数」。只挑最值得画成整页的重点瞬间，上限是天花板，不是必须写满的指标。`,
    '优先选 NSFW、暧昧挑逗、亲密接触、情欲高潮等成人向高张力画面；其次选关键冲突、情绪爆发、重要转折、强烈视觉冲击等剧情高光。日常寒暄、普通过渡、重复描写、纯心理活动、缺少画面价值的过场直接省略。通常一页即可；只有正文确实存在多个彼此独立、都值得单独成页的高光时才用多页，不要凑数拆页或重复同一画面。',
    '多页时按剧情先后输出，页面之间内容不要重复。最终 comicPlan 声明的总页数与实际 image### 块数必须一致，并且不超过本次上限；如果模型仍返回超过上限的页数，插件只保留排在前面的页。',
    '画风由出图渠道统一注入的前缀控制。页正文照全彩映画规则写成分镜描述，但不要写画风词、上色渲染词、质量口号、英文 layout 或参数。每页正文与画风前缀合计必须控制在 ' + maxChars + ' 字符以内；当前画风前缀占 ' + Math.max(0, Math.floor(prefixLength)) + ' 字符，每页正文最多 ' + budget + ' 字符。重点格把预算用在动作、接触受力、微表情、材质与光影上，避免空洞堆词。',
    '不要写「请画」「生成一张」等指令口吻；中文正文里不出现【】、冒号分栏、Markdown 或 JSON。台词、拟声和需要实际画出的字照规则用「」括起。',
    COMIC_BODY_LOCK_PROMPT,
    CHARACTER_ARCHIVE_PROMPT,
  ].join('\n');
}

export function buildComicMessages(
  context: STContext,
  targetFloor: number,
  preparedTarget: PreparedTargetText,
  libraryText?: string | null,
  prefixLength = 0,
  maxChars = 2000,
  maxPages = 2,
  scheme: ComicPromptScheme = 'dynamic',
): ChatMsg[] {
  const messages: ChatMsg[] = [];
  const charCard = fetchCharCard(context);
  if (charCard) messages.push({ role: 'system', content: buildCharCardSystem(charCard) });
  const persona = fetchUserPersona(context);
  if (persona) messages.push({ role: 'system', content: buildPersonaSystem(persona) });
  for (const entry of comicPromptEntries(scheme)) {
    messages.push({ role: 'system', content: renderComicPromptEntry(entry, libraryText) });
  }
  messages.push({
    role: 'system',
    content: scheme === 'cinematic'
      ? buildCinematicComicAdapter(prefixLength, maxChars, maxPages)
      : buildComicAdapter(prefixLength, maxChars, maxPages),
  });
  const targetText = preparedTarget.segments.map(segment => segment.text).join('\n\n');
  messages.push({
    role: 'user',
    content: `--- 待改编正文｜${roleLabel(context, targetFloor)} ---\n${targetText}`,
  });
  return messages;
}

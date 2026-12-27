import type { ChatMsg } from '@/api/client';
import type { PreparedTargetText } from '@/autoTag/clean';
import {
  buildCharCardSystem,
  buildPersonaSystem,
  fetchCharCard,
  fetchUserPersona,
} from '@/autoTag/context';
import { roleLabel } from '@/autoTag/prompt';
import type { STContext } from '@/st/context';

import rawPromptBook from './prompts/moss-dynamic-pages-v3.json?raw';

export const COMIC_PROMPT_FILE = 'MOSS中文-动态多页版-v3（画风由智绘姬控制）.json';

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

const builtinPromptEntries = parseComicPromptBook(rawPromptBook);
const EMPTY_LIBRARY = '（当前角色库为空）';

export function comicPromptEntries(): readonly ComicPromptEntry[] {
  return builtinPromptEntries;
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

export function buildComicAdapter(prefixLength: number, maxChars: number): string {
  const budget = Math.max(1, Math.floor(maxChars - Math.max(0, prefixLength)));
  return [
    '【柏宝绘 · 漫画模式适配说明】',
    '本次是独立的一次漫画提示词生成请求，不是续写聊天。下方【待改编正文】已经写完，请把它当作本轮正文，直接按上面的漫画规则为它产出画面。',
    '只输出 `<!-- comicPlan ... -->` 注释，以及紧随其后的规定数量的 `<image>image###……###</image>` 块。`now_plot` 里的故事已经由用户给出，不要续写、改写、润色或复述正文，也不要输出 `<now_plot>`、思考块或任何额外说明。',
    '每一页是一张完整的整页多格漫画，不是单幅插画；一页对应一个 `image###…###` 块。分镜之间输出实际换行，不要输出字面的反斜杠加 n。',
    '画风由出图渠道统一注入的前缀控制，页正文照文件规则书写。每页正文与画风前缀合计必须控制在 ' + maxChars + ' 字符以内；当前画风前缀占 ' + Math.max(0, Math.floor(prefixLength)) + ' 字符，每页正文最多 ' + budget + ' 字符。',
  ].join('\n');
}

export function buildComicMessages(
  context: STContext,
  targetFloor: number,
  preparedTarget: PreparedTargetText,
  libraryText?: string | null,
  prefixLength = 0,
  maxChars = 2000,
): ChatMsg[] {
  const messages: ChatMsg[] = [];
  const charCard = fetchCharCard(context);
  if (charCard) messages.push({ role: 'system', content: buildCharCardSystem(charCard) });
  const persona = fetchUserPersona(context);
  if (persona) messages.push({ role: 'system', content: buildPersonaSystem(persona) });
  for (const entry of builtinPromptEntries) {
    messages.push({ role: 'system', content: renderComicPromptEntry(entry, libraryText) });
  }
  messages.push({ role: 'system', content: buildComicAdapter(prefixLength, maxChars) });
  const targetText = preparedTarget.segments.map(segment => segment.text).join('\n\n');
  messages.push({
    role: 'user',
    content: `--- 待改编正文｜${roleLabel(context, targetFloor)} ---\n${targetText}`,
  });
  return messages;
}

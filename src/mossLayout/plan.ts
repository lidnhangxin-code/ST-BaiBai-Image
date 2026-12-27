import type { TargetSegment } from '@/autoTag/clean';
import { extractCharacterArchive } from '@/autoTag/charArchive';
import type { ImageInsertion, ImagePlan } from '@/autoTag/protocol';
import {
  normalizeOrientation,
  orientationOfSize,
  parseSize,
  type Orientation,
} from '@/backends/size';

/**
 * 解析 Mosslayout V11.46 预设生成的输出。
 *
 * 预设吐的是 <images><image>…<regex>锚点</regex><size>1248x832</size>
 * <prompts>{A 档 layout JSON}</prompts></image></images>。latent.moe 原生接口只收纯文本，
 * 所以这里只取文字：把 summary.caption 与各 item.caption 按原顺序拼成一段可直接阅读的画面描述，
 * 丢掉 bbox / label / JSON 外壳；<regex> 锚点映射回插件的 P# 段落，<size> 换成画幅方向。
 */

/** 单楼最多接受多少张；预设自身建议 4–10 张，这里取上限 10。 */
export const MOSS_LAYOUT_MAX_IMAGES = 10;

export interface MossLayoutParseOptions {
  maxImages?: number;
}

export type MossPromptFormat = 'layout' | 'text' | 'empty';

export interface MossFlattenedPrompt {
  text: string;
  format: MossPromptFormat;
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** 清掉误入 prompt 的调用块与输出标签，保证最终纯文本干净。 */
function cleanPromptText(value: string): string {
  return oneLine(
    value
      .replace(/\$\$[\s\S]*?\$\$/g, ' ')
      .replace(/\$\{[\s\S]*?\}\$/g, ' ')
      .replace(/<\/?(?:sāfe|safe)[^>]*>/gi, ' ')
      .replace(
        /<\/?(?:images?|prompts?|regex|title_styled|anima_tag_think|tag_think|imgthink|think|thinking|bbi_image|tag|nl|negative|characters|size)\b[^>]*>/gi,
        ' ',
      ),
  );
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function flattenLayoutObject(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  const layout = value as { summary?: unknown; items?: unknown };
  if (!layout.summary || typeof layout.summary !== 'object') return '';
  const summary = layout.summary as { caption?: unknown };
  const parts: string[] = [];
  if (typeof summary.caption === 'string' && summary.caption.trim()) parts.push(summary.caption);
  if (Array.isArray(layout.items)) {
    for (const item of layout.items) {
      if (!item || typeof item !== 'object') continue;
      const caption = (item as { caption?: unknown }).caption;
      if (typeof caption === 'string' && caption.trim()) parts.push(caption);
    }
  }
  return cleanPromptText(parts.join(' '));
}

/**
 * 把 <prompts> 内容展平成一段纯文本。
 *
 * 合法 A 档 layout JSON：取 summary.caption + 各 item.caption，按数组顺序拼接（object 的
 * caption 也保留，它描述家具、道具、地面与光线）。若模型按预设的后端降级口径直接给了
 * 整段文字，则原样清洗后返回；看起来是 JSON 却解析失败时返回空，交给上层重试。
 */
export function flattenMossLayoutPrompts(raw: string): MossFlattenedPrompt {
  const trimmed = String(raw ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!trimmed) return { text: '', format: 'empty' };

  let parsed = tryParseJson(trimmed);
  if (parsed === null) {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) parsed = tryParseJson(trimmed.slice(start, end + 1));
  }
  if (parsed !== null) {
    const text = flattenLayoutObject(parsed);
    return text ? { text, format: 'layout' } : { text: '', format: 'empty' };
  }

  // 花括号开头/带 layout 关键字的残破 JSON 不当作普通文本发送，让 runner 重试或报错。
  const looksLikeLayoutJson =
    /^[{[]/.test(trimmed) ||
    (trimmed.includes('"summary"') && trimmed.includes('"items"') && trimmed.includes('"bbox"'));
  if (looksLikeLayoutJson) return { text: '', format: 'empty' };

  const text = cleanPromptText(trimmed);
  return text ? { text, format: 'text' } : { text: '', format: 'empty' };
}

const PLACEHOLDER_ANCHORS = new Set(['挂载点文本', 'original text', '原文']);

function extractAnchor(block: string): string {
  const tagged = block.match(/<regex\b[^>]*>([\s\S]*?)<\/regex>/i)?.[1];
  const raw = tagged ?? block.match(/\bregex\s*[:：]\s*([^\n\r<]+)/i)?.[1] ?? '';
  const anchor = raw
    .replace(/<[^>]+>/g, ' ')
    .trim()
    .replace(/^[`"'“”‘’]+|[`"'“”‘’]+$/g, '')
    .trim();
  if (!anchor || /^x+$/i.test(anchor) || PLACEHOLDER_ANCHORS.has(anchor.toLowerCase())) return '';
  return oneLine(anchor);
}

/** 去空白与标点后比较，容忍模型少一个逗号/引号；保留所有文字与数字。 */
function normalizeForMatch(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** 锚点优先落到包含它的未占用段落；匹配不上时按图片顺序回落到对应段落。 */
function positionForAnchor(
  anchor: string,
  segments: TargetSegment[],
  used: ReadonlySet<string>,
  imageIndex: number,
): string {
  const needle = normalizeForMatch(anchor);
  if (needle.length >= 2) {
    const unused = segments.find(
      segment => !used.has(segment.id) && normalizeForMatch(segment.text).includes(needle),
    );
    if (unused) return unused.id;
    const any = segments.find(segment => normalizeForMatch(segment.text).includes(needle));
    if (any) return any.id;
  }
  return segments[Math.min(imageIndex, segments.length - 1)]?.id ?? '';
}

/** <size> → 画幅方向；1248x832=横，832x1248=竖，1024x1024=方，缺省/乱值回落竖屏。 */
export function mossLayoutOrientation(raw: string): Orientation {
  const text = oneLine(raw);
  const pixels = parseSize(text);
  if (pixels) return orientationOfSize(pixels);
  const ratio = text.match(/(\d+(?:\.\d+)?)\s*[:：]\s*(\d+(?:\.\d+)?)/);
  if (ratio && Number(ratio[1]) > 0 && Number(ratio[2]) > 0) {
    const width = Number(ratio[1]);
    const height = Number(ratio[2]);
    if (width === height) return 'square';
    return width > height ? 'landscape' : 'portrait';
  }
  return normalizeOrientation(text);
}

const THINK_TAG_PATTERN =
  /<(anima_tag_think|Tag_think|imgthink|think|thinking)\b[^>]*>[\s\S]*?<\/\1>/gi;

export function parseMossLayoutPlan(
  raw: string,
  segments: TargetSegment[],
  options: MossLayoutParseOptions = {},
): ImagePlan {
  if (!segments.length) throw new Error('目标正文没有可插入位置');
  const stripped = String(raw ?? '').replace(THINK_TAG_PATTERN, '');
  // 思考块已先剥离：其中的示例档案不算数；真实档案取出后不进入 caption。
  const archive = extractCharacterArchive(stripped, segments);
  const cleaned = archive.text;
  const wrapper = cleaned.match(/<images\b[^>]*>([\s\S]*?)<\/images>/i);
  const source = wrapper ? wrapper[1] : cleaned;
  const blocks = [...source.matchAll(/<image\b[^>]*>([\s\S]*?)<\/image>/gi)].map(match => match[1] ?? '');
  if (!blocks.length) throw new Error('Mosslayout 没有返回 <images>…</images> 图片集');

  const maxImages = Math.max(
    1,
    Math.floor(Number(options.maxImages) || MOSS_LAYOUT_MAX_IMAGES),
  );
  const sourceLines = new Map(segments.map(segment => [segment.id, segment.sourceLine]));
  const used = new Set<string>();
  const images: ImageInsertion[] = [];
  for (let index = 0; index < blocks.length && images.length < maxImages; index += 1) {
    const block = blocks[index] ?? '';
    const promptsRaw = block.match(/<prompts\b[^>]*>([\s\S]*?)<\/prompts>/i)?.[1];
    if (promptsRaw === undefined) continue;
    const flattened = flattenMossLayoutPrompts(promptsRaw);
    if (!flattened.text) continue;
    const position = positionForAnchor(extractAnchor(block), segments, used, index);
    const sourceLine = sourceLines.get(position);
    if (sourceLine === undefined) continue;
    const sizeRaw = block.match(/<size\b[^>]*>([\s\S]*?)<\/size>/i)?.[1] ?? '';
    images.push({
      position,
      sourceLine,
      tag: '',
      nl: flattened.text,
      negative: '',
      characters: [],
      size: mossLayoutOrientation(sizeRaw),
    });
    used.add(position);
  }
  if (!images.length) throw new Error('Mosslayout 返回的 <image> 块没有可用的 <prompts> 画面描述');
  return {
    images,
    changes: archive.changes,
    ...(archive.warning ? { charArchiveWarning: archive.warning } : {}),
  };
}

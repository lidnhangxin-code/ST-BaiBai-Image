import type { ImageInsertion, ImagePlan } from '@/autoTag/protocol';
import type { TargetSegment } from '@/autoTag/clean';
import { FORBIDDEN_SUBTAG } from '@/st/imageTagRegex';

/** 单楼漫画页数硬上限；参考文件建议长章节 5–8 页，这里留出一点余量。 */
export const COMIC_MAX_PAGES = 12;

export interface ComicPlanOptions {
  maxPages?: number;
}

function normalizePageBody(raw: string): string {
  return raw
    .replace(/<\/?image\b[^>]*>/gi, '')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 解析漫画提示词文件要求的主模型输出：
 * 正文（可选，已由原楼层提供）之后是一段 comicPlan 注释，再逐页输出 image###…### 块。
 * 只取页面块，页面正文里的中文分镜与实际换行原样保留。
 */
export function parseComicPlan(
  raw: string,
  segments: TargetSegment[],
  options: ComicPlanOptions = {},
): ImagePlan {
  if (!segments.length) throw new Error('目标正文没有可插入位置');
  const maxPages = Math.max(1, Math.floor(Number(options.maxPages) || COMIC_MAX_PAGES));
  let cleaned = String(raw ?? '')
    .replace(/<(?:think|thinking)\b[^>]*>[\s\S]*?<\/(?:think|thinking)>/gi, '')
    .replace(/<now_plot\b[^>]*>[\s\S]*?<\/now_plot>/gi, '');
  // 有些模型会把 now_plot 或前言留到 comicPlan 之前；从计划注释处起读，避免误收前言里的示例块。
  const planMatch = cleaned.match(/<!--\s*comicPlan\b([\s\S]*?)-->/i);
  if (planMatch) {
    const at = planMatch.index ?? 0;
    cleaned = cleaned.slice(at);
  }
  const declaredMatch = planMatch?.[1].match(/总页数\s*[:：]\s*(\d+)\s*页?/i);
  const declaredTotal = declaredMatch ? Number(declaredMatch[1]) : null;

  const source = cleaned
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?image\b[^>]*>/gi, ' ');
  const blockMatches = [...source.matchAll(/image###([\s\S]*?)###/gi)];
  if (!blockMatches.length) throw new Error('漫画模式没有返回 image###…### 页块');
  if (blockMatches.length > maxPages) {
    throw new Error(`漫画模式返回了 ${blockMatches.length} 页，超过单楼上限 ${maxPages} 页`);
  }
  if (declaredTotal !== null && declaredTotal !== blockMatches.length) {
    throw new Error(`漫画 comicPlan 声明 ${declaredTotal} 页，实际返回 ${blockMatches.length} 页`);
  }

  const last = segments[segments.length - 1];
  const images: ImageInsertion[] = blockMatches.map((match, index) => {
    const body = normalizePageBody(match[1] ?? '');
    if (!body) throw new Error(`漫画第 ${index + 1} 页内容为空`);
    if (FORBIDDEN_SUBTAG.test(body)) {
      throw new Error(`漫画第 ${index + 1} 页混入了插件保留标签`);
    }
    return {
      position: last.id,
      sourceLine: last.sourceLine,
      tag: '',
      nl: '',
      negative: '',
      characters: [],
      size: 'portrait' as const,
      comic: body,
    };
  });
  return { images, changes: [] };
}

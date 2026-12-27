import type { TargetSegment } from '@/autoTag/clean';
import { parseCharacterChanges, type CharChange } from '@/autoTag/protocol';

/**
 * 特殊生图模式(漫画 / Mosslayout)的角色档案元数据。
 *
 * 这些模式各有自己的画面输出协议,无法直接使用普通插画的 JSON `changes`。插件在
 * 同一次请求里追加一个保留 HTML 注释:模型先确定本楼角色档案,再写画面;解析器取出
 * 注释并从画面文本中剥离,零额外请求。只记录长期固定外貌,实时衣着留在当页提示词。
 */
export const CHARACTER_ARCHIVE_MARKER = 'bbiCharProfile';

export const CHAR_ARCHIVE_MISSING_WARNING = '本次生图响应缺少角色档案块，角色库保持原样';
export const CHAR_ARCHIVE_INVALID_WARNING = '角色档案块格式有误，本次未更新角色库';

export const CHARACTER_ARCHIVE_PROMPT = `【同一次请求内维护角色固定外貌库（插件保留元数据）】
除本次模式的画面内容外，还必须输出且只输出一个角色档案 HTML 注释。顺序：本次模式的计划/思考（如有）之后、第一个画面块之前，先输出版块，再输出画面；不要把它放进任何 <image>、<prompts>、<images>、分镜或 caption 里：
<!-- bbiCharProfile
{"changes":[...]}
-->

档案规则：
1. 通读完整目标正文，并与当前【角色固定外貌库】核对。只为有名字且有持续角色意义的正式角色首次建档；无名一次性路人、群众不建档。已建档角色沿用库中原名，同名不重复 field:"new"。
2. 新角色写 {"name":"角色名","field":"new","fields":{"sex":"1girl","hair":"long black hair","eyes":"blue eyes","body":"petite, small breasts"},"reason":"首次出场"}。fields 可含 fandom/sex/hair/eyes/skin/body/extra/outfit；hair 必须同时写明发色和长度或发型，eyes 必须带瞳色，body 必须同时写明稳定体型与胸型（如 petite / slim / tall / muscular 搭配 flat chest / small breasts / medium breasts / large breasts），hair 或 eyes 缺失会被丢弃，body 同样必须填写完整，否则无法锁定后续每页身材。正文或设定没写时，结合世界观、身份与性格一次性补出简洁协调、以后不再更改的固定特征。fandom 仅在能可靠判定同人作品时写模型可识别的英文 Danbooru 身份（character name (copyright name)），原创角色省略。
3. 已建档角色只有在本楼正文明确发生永久变化（永久换装、染发、剪发、留疤、成长、永久变身等）时才报告 {"name":"角色名","field":"hair","value":"short red hair","reason":"永久剪发"}；field 只可用 sex/hair/eyes/skin/body/extra/outfit/fandom。静态角色卡或世界书的旧设定不得覆盖库中已经发生的变化；无法确认是永久变化就不报告。
4. 只记录长期固定的身份与身体特征。当前服装、临时换装、姿势、表情、动作、临时伤势、湿身、伪装、光线等实时状态一律留给当页画面，不进入档案。outfit 只填长期不换的招牌着装；普通换装留空，只有持久换装才作为永久变化报告。
5. 没有建档或永久变化时输出 {"changes":[]}。档案块必须存在：合法 JSON，双引号，无注释，字符串里不要出现 -->，块外不解释档案。它不计入页数、字数、分镜或 caption，也不要复制进画面正文。`;

function archiveBlockPattern(): RegExp {
  return /<!--\s*bbiCharProfile\b([\s\S]*?)-->/gi;
}

export interface ExtractedCharacterArchive {
  /** 剥掉档案注释后的原文，继续交给各模式的画面解析器。 */
  text: string;
  changes: CharChange[];
  /** 档案块缺失或损坏时的用户提示；图片仍按原流程解析。 */
  warning?: string;
}

function parseArchiveEnvelope(body: string): unknown[] | null {
  let text = body.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const readChanges = (candidate: string): unknown[] | null => {
    try {
      const value: unknown = JSON.parse(candidate);
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
      const changes = (value as { changes?: unknown }).changes;
      return Array.isArray(changes) ? changes : null;
    } catch {
      return null;
    }
  };
  let parsed = readChanges(text);
  if (parsed !== null) return parsed;
  // 容忍注释里除 JSON 外多带了少量文字：只取最外层花括号重试。
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    text = text.slice(start, end + 1);
    parsed = readChanges(text);
  }
  return parsed;
}

/**
 * 从特殊模式的原始响应中提取角色档案。调用方需先剥掉思考块等非输出区域，
 * 避免把示例注释当成真实档案。特殊模式不使用 @ 位置锚点，档案变更统一按本楼生效。
 */
export function extractCharacterArchive(
  raw: string,
  segments: TargetSegment[],
): ExtractedCharacterArchive {
  const matches = [...String(raw ?? '').matchAll(archiveBlockPattern())];
  if (!matches.length) {
    return { text: String(raw ?? ''), changes: [], warning: CHAR_ARCHIVE_MISSING_WARNING };
  }
  let parsed: unknown[] | null = null;
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    parsed = parseArchiveEnvelope(matches[index]?.[1] ?? '');
    if (parsed !== null) break;
  }
  const text = String(raw ?? '').replace(archiveBlockPattern(), '');
  if (parsed === null) {
    return { text, changes: [], warning: CHAR_ARCHIVE_INVALID_WARNING };
  }
  const positions = new Map(segments.map(segment => [segment.id, segment.sourceLine]));
  return { text, changes: parseCharacterChanges(parsed, positions, { floorWide: true }) };
}

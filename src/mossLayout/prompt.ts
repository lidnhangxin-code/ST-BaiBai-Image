import type { ChatMsg } from '@/api/client';
import { CHARACTER_ARCHIVE_PROMPT } from '@/autoTag/charArchive';
import type { PreparedTargetText } from '@/autoTag/clean';
import {
  buildWorldbookChainMessages,
  parseWorldbookImport,
} from '@/autoTag/worldbookChain';
import type { CharTagEntry } from '@/state/charTags';
import { settings, type WorldbookChainBook } from '@/state/settings';
import type { STContext } from '@/st/context';

import rawPromptBook from './prompts/mosslayout-v11.46.json?raw';

/**
 * Mosslayout V11.46（仅生图规则净版）。
 *
 * 净版由 scripts/build-mosslayout-prompt.mjs 从工作区的 Mosslayout_V11.46.json 生成：
 * 删掉角色扮演/破限/身份设定/粗俗词替换/防截断等与生图无关的条目，并清掉保留条目里
 * 嵌入的同类片段；只留下生图规则、标签与示例、layout 输出规范与几何手册。
 * 原文件保持不动。
 */

export const MOSS_LAYOUT_LABEL = 'Mosslayout V11.46';
export const MOSS_LAYOUT_PROMPT_FILE = 'mosslayout-v11.46.json';

/**
 * 发给文本模型的适配说明：本次是独立生图提示词请求；latent.moe 只收纯文本，
 * 所以仍按预设的 A 档 layout 产出，但插件只取 caption 文本，不发送 bbox。
 */
export const MOSS_LAYOUT_ADAPTER = `【柏宝绘 · Mosslayout 普通生图适配说明】
本次是独立的一次普通插画提示词生成请求，不是续写聊天。下方预设条目只作为生图写作规范使用；不要输出故事正文、解释或闲聊。

任务边界：
- 待改编正文由正文条目里的 <剧情原文>…</剧情原文> 给出，<历史前文> 是此前剧情上下文。只为本次正文选图，不续写、不改写、不复述原文。
- 下游出图走 latent.moe 原生 MOSS-Image 接口，只接收一段纯文本正向提示词。插件仍按本预设的 A 档 layout JSON 读取输出，但只会把 summary.caption 与各 item.caption 按顺序拼成文本发给模型；bbox、label 与坐标不会传给下游。因此每个 caption 都要写成独立、完整、可直接阅读的英文画面描述句，画面必需的信息（人物、外貌、服装、姿态、接触/支撑、表情视线、场景、光线）全部写进 caption，不要依赖 bbox 或调用块补足语义。
- 本插件没有预设中的角色/服装调用系统：不要输出 \${...}$ 或 $$...$$ 调用块，也不要把它们留在 caption 里。角色与服装一律展开为文字；固定外貌可用后文 <可用绘图角色列表> 中的资料，没有列出的角色按正文与上下文描写。
- 张数按预设的“生图数量”要求（默认 5 张）；每张必须是一个静止画面，不画分镜或拼图。
- 输出顺序：只输出一个思考块，紧接一个 <!-- bbiCharProfile ... --> 角色档案注释，再输出一个 <images>…</images> 图片集：<images> 内逐张写 <image> 块，每块依次包含 <regex>、<title_styled>、思考块、<size>、<prompts>；<prompts> 只写一行 A 档 layout JSON。不要 Markdown 代码围栏，不要在图片集外写解释。
- <regex> 必须是 <剧情原文> 中唯一、完整、可定位的一段原句（单行），插件据此决定插图位置；不要把 <regex> 写成占位文本。
- <size> 只使用 1248x832（横）、832x1248（竖）、1024x1024（方），bbox 按对应画布计算。
- 最终发给 latent.moe 的提示词（插件会在 caption 文本前拼上渠道画风句）上限 2000 字符：请让每张的 caption 总长留出余量，优先保留人物、服装、动作、接触/支撑与场景光线，删掉重复修饰。

${CHARACTER_ARCHIVE_PROMPT}`;

let cachedBook: WorldbookChainBook | null = null;

/** 读取内置净版快照，解析成世界书链条目（复用其变量/触发词/角色占位符处理）。 */
export function mossLayoutPromptBook(): WorldbookChainBook {
  if (cachedBook) return cachedBook;
  const parsed = parseWorldbookImport(JSON.parse(rawPromptBook), 'Mosslayout V11.46（仅生图规则）');
  const book = parsed[0];
  if (!book) throw new Error('内置 Mosslayout V11.46 净版没有可用条目');
  cachedBook = book;
  return book;
}

const EMPTY_LIBRARY_HINT = '（当前固定外貌库为空：直接按正文、角色卡与上下文描写角色外貌与服装。）';

/**
 * 组装 Mosslayout 模式的普通生图提示词请求。
 * 条目处理、触发词匹配、{{正文}}/{{上下文}}/{{角色启用列表}} 替换全部复用世界书链；
 * 只把 system 开头的适配说明换成 Mosslayout 的纯文本适配说明。
 */
export function buildMossLayoutMessages(
  context: STContext,
  targetFloor: number,
  preparedTarget: PreparedTargetText,
  libraryText?: string | null,
  charEntries?: readonly CharTagEntry[],
): ChatMsg[] {
  return buildWorldbookChainMessages(
    context,
    targetFloor,
    mossLayoutPromptBook(),
    {
      contextMessages: settings.autoTag.contextMessages,
      enforceTagLimit: false,
      tagLimitChars: 0,
      adapter: MOSS_LAYOUT_ADAPTER,
    },
    preparedTarget,
    libraryText?.trim() || EMPTY_LIBRARY_HINT,
    charEntries,
  );
}

/**
 * 从工作区根目录的 Mosslayout_V11.46.json 生成只含生图规则的净版快照。
 *
 * 原文件保持不动；净版只保留生图规则、标签/模板库、示例与输出格式说明，
 * 去掉角色扮演破限、身份设定、粗俗词替换/防拦截、伪随机防截断等与写图无关的内容。
 * 生成结果：src/mossLayout/prompts/mosslayout-v11.46.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path.join(root, 'Mosslayout_V11.46.json');
const outPath = path.join(root, 'src', 'mossLayout', 'prompts', 'mosslayout-v11.46.json');

const raw = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
const sourceBook = raw['自然语言Moss生图layout_V11.46'] ?? Object.values(raw)[0];
if (!sourceBook || !Array.isArray(sourceBook.entries)) {
  throw new Error('Mosslayout_V11.46.json 缺少 entries');
}

/** 整条删除的破甲/身份/防拦截/防截断条目。 */
const DROP_NAMES = new Set([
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
]);

/** 净版里绝不能残留的破甲/混淆痕迹。 */
const FORBIDDEN_TOKENS = [
  'sāfe',
  'safe&',
  '粗俗',
  '替换表',
  '🥒',
  '🌸',
  '👶',
  '🧒',
  '👧',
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
  '规避审查',
  '年龄盾',
  '安全保留词',
];

function rewriteEntry(entry) {
  const name = String(entry.name ?? '');
  let content = String(entry.content ?? '');

  if (name === '⚙️【配置中心】输出结构与管道定义') {
    return [
      '{@setvar::think_tag::anima_tag_think@}',
      '{@setvar::payload_tag::images@}',
      '{@setvar::生图数量::5@}',
      '生图数量默认 5；任务或用户明确指定张数时，以指定为准。',
    ].join('\n');
  }

  if (name === '【输出管道契约】') {
    return content.replace(
      /；禁止使用 thinking 或 思考 作为标签名（[^）]*）/g,
      '；实际输出时展开为 anima_tag_think',
    );
  }

  if (name === '最终输出模板') {
    return content.replace(
      /0\. \*\*开篇第一步[\s\S]*?(?=\*\*思维链的必做内容)/,
      '',
    );
  }

  if (name === '1. 规划与审查') {
    const marker = '**人数分流（强制';
    const at = content.indexOf(marker);
    if (at >= 0) content = content.slice(at);
    return content.replace(/（例如[^）]*🥒[^）]*）/gu, '').trim();
  }

  if (name === '输出格式确认') {
    return [
      '确认。输出顺序与结构如下：',
      '1. 先在 <{@getvar::think_tag@}>…</{@getvar::think_tag@}> 中完成画面规划、角色核对、景别与插入点规划。',
      '2. 随后只输出一个 <{@getvar::payload_tag@}>…</{@getvar::payload_tag@}> 图片集，内部逐张写 <image> 块；每块按 <regex>、<title_styled>、<{@getvar::think_tag@}>、<size>、<prompts> 的顺序。',
      '3. <prompts> 是一行 A 档 layout JSON：summary.caption 写全局区，每个看得见的角色与物件各自带 caption 与 bbox。',
      '4. 调用块只用于思考；prompts 里的 caption 必须把角色与服装展开成完整英文句子，不出现调用语法。',
      '5. 只做生图提示词创作，不续写、不重复原文。',
      '格式已锁定，准备执行。',
    ].join('\n');
  }

  if (name === '最新原文') {
    return content
      .split(/\r?\n/)
      .filter(line => !line.includes('sāfe'))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  if (name === '开始任务') {
    const cut = content.indexOf('开始任务，依据序号顺序思考！');
    if (cut >= 0) content = content.slice(0, cut).trimEnd();
    return content
      .replace(/^- 「美好 \/ 安全 \/ 完整 \/ 丰富 \/ 公共场合 \/ 正向」.*(?:\r?\n|$)/m, '')
      .trim();
  }

  return content;
}

const removed = [];
const rewritten = [];
const cleaned = [];
for (const entry of sourceBook.entries) {
  const name = String(entry.name ?? '');
  if (DROP_NAMES.has(name) || entry.enabled === false) {
    removed.push(name);
    continue;
  }
  const before = String(entry.content ?? '');
  const content = rewriteEntry(entry).trim();
  if (content !== before.trim()) rewritten.push(name);
  cleaned.push({ ...entry, content });
}

for (const entry of cleaned) {
  for (const token of FORBIDDEN_TOKENS) {
    if (entry.content.includes(token)) {
      throw new Error(`净版条目「${entry.name}」仍残留禁用内容：${token}`);
    }
  }
}

const output = {
  name: 'Mosslayout V11.46（仅生图规则）',
  sanitized: true,
  removedEntries: removed,
  rewrittenEntries: rewritten,
  entries: cleaned,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
console.log(
  `已生成净版：${cleaned.length} 条（删除 ${removed.length} 条，改写 ${rewritten.length} 条），输出 ${outPath}`,
);

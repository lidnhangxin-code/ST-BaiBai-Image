export const COMIC_PROMPT_SCHEMES = [
  { value: 'dynamic', label: '动态多页 v3' },
  { value: 'cinematic', label: '全彩映画 V8' },
] as const;

export type ComicPromptScheme = (typeof COMIC_PROMPT_SCHEMES)[number]['value'];

export function normalizeComicPromptScheme(value: unknown): ComicPromptScheme {
  return value === 'cinematic' ? 'cinematic' : 'dynamic';
}

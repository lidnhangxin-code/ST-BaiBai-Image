import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  context: null as Record<string, any> | null,
}));

vi.mock('@/st/context', () => ({
  getContext: () => mocks.context,
}));

async function hydrate(stored: Record<string, unknown>) {
  mocks.context = {
    extensionSettings: { baibai_image: stored },
    saveSettingsDebounced: vi.fn(),
  };
  const mod = await import('@/state/settings');
  await mod.hydrateSettings();
  return mod;
}

describe('漫画模式设置迁移', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('toastr', { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() });
    vi.stubGlobal('window', { addEventListener: vi.fn(), dispatchEvent: vi.fn() });
  });

  it('旧配置没有 comicMode 时默认关闭并使用动态多页 v3', async () => {
    const { settings } = await hydrate({ autoTag: { enabled: true } });
    expect(settings.comicMode).toEqual({ enabled: false, promptScheme: 'dynamic' });
  });

  it('旧配置只有漫画开关时，提示词方案默认动态多页 v3', async () => {
    const { settings } = await hydrate({ comicMode: { enabled: true } });
    expect(settings.comicMode.enabled).toBe(true);
    expect(settings.comicMode.promptScheme).toBe('dynamic');
  });

  it('保存的全彩映画 V8 方案回灌', async () => {
    const { settings } = await hydrate({ comicMode: { enabled: true, promptScheme: 'cinematic' } });
    expect(settings.comicMode).toEqual({ enabled: true, promptScheme: 'cinematic' });
  });

  it('非法值回落关闭', async () => {
    const { settings } = await hydrate({ comicMode: { enabled: 'yes' } });
    expect(settings.comicMode.enabled).toBe(false);
  });

  it('非法提示词方案回落动态多页 v3', async () => {
    const { settings } = await hydrate({ comicMode: { enabled: true, promptScheme: 'v8-typo' } });
    expect(settings.comicMode).toEqual({ enabled: true, promptScheme: 'dynamic' });
  });
});

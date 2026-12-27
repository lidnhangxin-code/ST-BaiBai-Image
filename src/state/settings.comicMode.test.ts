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

  it('旧配置没有 comicMode 时默认关闭', async () => {
    const { settings } = await hydrate({ autoTag: { enabled: true } });
    expect(settings.comicMode).toEqual({ enabled: false });
  });

  it('保存的漫画开关值回灌', async () => {
    const { settings } = await hydrate({ comicMode: { enabled: true } });
    expect(settings.comicMode.enabled).toBe(true);
  });

  it('非法值回落关闭', async () => {
    const { settings } = await hydrate({ comicMode: { enabled: 'yes' } });
    expect(settings.comicMode.enabled).toBe(false);
  });
});

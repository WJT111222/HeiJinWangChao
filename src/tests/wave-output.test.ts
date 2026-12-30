import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { canResumeWriting, captureStoryWriting, resolveStoryPreset } from '../presets/library';
import { controls, editOutput, emptyOverride } from '../presets/peintureSettings';
import { scriptOrder } from '../presets/scriptOrder';
import { presetHostAdapter } from '../presets/tavern/hostAdapters';
import { adaptWave1203Preset } from '../presets/wave1203/compat';
import wave1203 from '../presets/resources/peinture-1203-manifest.json';
import wave1228 from '../presets/resources/peinture-1228-manifest.json';
import source1203 from '../presets/resources/peinture-1203.json?raw';
import source1228 from '../presets/resources/peinture-1228.json?raw';
import { defaultSettings } from '../ui/settings/model';

// Captured at 45f39af0, before correcting the executable copy.
for (const [definition, raw, digest] of [
  [wave1203, source1203, '282469c776c8e998f2cc50efdd829b7c4841c8250189b43ad8f7866a75d41997'],
  [wave1228, source1228, '596c894d6b583e9c9b4081f0ec64c0218af01e44dff07ffa1a30ea4269e714d7'],
] as const) {
  it('R1 输出 ' + definition.id + ' 保持写作指纹的脚本输入，仅在执行副本中修正读取函数', async () => {
    const pack = await resolveStoryPreset({ definition });
    const adapter = presetHostAdapter(definition.id)!;
    for (const script of scriptOrder(pack.scripts)) {
      const before = script.content;
      const runtime = adapter.executionSource!(script);
      if (script.id !== controls.mainScript) {
        expect(runtime === before).toBe(true);
        continue;
      }
      expect(createHash('sha256').update(script.content).digest('hex')).toBe(digest);
      const read = 'return { mode: WAVE_OUT_STATE.mode, unescape: WAVE_OUT_STATE.unescape };';
      expect(runtime.includes(read)).toBe(true);
      expect(runtime.replace(read, read.replace('WAVE_OUT_STATE.unescape', 'prefs.unescape === true')) === before).toBe(true);
      expect(script.content === before).toBe(true);
    }
  });

  it('R1 输出 ' + definition.id + ' 同名片段不会被请求准备替换', () => {
    const data = JSON.parse(raw);
    const main = data.extensions.tavern_helper.scripts.find((item: { id: string }) => item.id === controls.mainScript);
    const unrelated = "function other() {\n    return { mode: 'native', unescape: WAVE_OUT_STATE.unescape };\n}";
    main.content = unrelated + '\n' + main.content + '\n' + unrelated;
    const adapted = JSON.parse(adaptWave1203Preset(JSON.stringify(data)));
    const script = adapted.extensions.tavern_helper.scripts.find((item: { id: string }) => item.id === controls.mainScript);
    const runtime = presetHostAdapter(definition.id)!.executionSource!(script);
    expect(runtime.startsWith(unrelated)).toBe(true);
    expect(runtime.endsWith(unrelated)).toBe(true);
  });
}

it('R1 输出 1203 草稿仍区分输出模式、还原额外转义、脚本启用和版本', async () => {
  const prompts = defaultSettings().prompts;
  const pack = await resolveStoryPreset({ definition: wave1203 });
  const preferences = emptyOverride(pack);
  const overrides = editOutput(preferences, { mode: 'text', unescape: true });
  const current = await captureStoryWriting({ definition: wave1203, overrides }, prompts);
  for (const selection of [
    { definition: wave1203, overrides: editOutput(preferences, { mode: 'native', unescape: true }) },
    { definition: wave1203, overrides: editOutput(preferences, { mode: 'text', unescape: false }) },
    { definition: wave1203, overrides: { ...overrides, scripts: { [controls.mainScript]: { enabled: false } } } },
    { definition: wave1228 },
  ]) {
    const changed = await captureStoryWriting(selection, prompts);
    expect(await canResumeWriting(current, changed, selection)).toBe(false);
  }
});

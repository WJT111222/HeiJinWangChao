import type { PackageOverride } from '../../presets/package';
import type { Protocol } from '../../services/ai/configuration';

interface LiteraryOption {
  name: string;
  preset: string;
  protocol?: Protocol;
  kind?: 'exploration' | 'adventure';
  mode?: 'opening' | 'regular';
  edition?: 'v2' | 'v3';
  love?: boolean;
}

export const literaryOptions: LiteraryOption[] = [
  { name: 'wave1118-slots', preset: 'peinture-1118' },
  { name: 'wave1124-layout', preset: 'peinture-1124' },
  { name: 'wave1124-import', preset: 'peinture-1124' },
  { name: 'wave1124-legacy', preset: 'peinture-1124' },
  { name: 'wave1124-mismatch', preset: 'peinture-1124' },
  { name: 'wave1203-standard', preset: 'peinture-1203', protocol: 'gemini' },
  { name: 'wave1203-off', preset: 'peinture-1203', protocol: 'gemini' },
  { name: 'cat217-menu', preset: 'meowssiah' },
  { name: 'cat219-menu', preset: 'meowssiah-219' },
  { name: 'cat219-legacy', preset: 'meowssiah-219' },
  { name: 'hulu-depth', preset: 'huluhulu-120' },
  { name: 'corridor-slots', preset: 'creation-corridor-086' },
  { name: 'corridor-named', preset: 'creation-corridor-086' },
  { name: 'corridor-required', preset: 'creation-corridor-086', protocol: 'anthropic' },
  { name: 'corridor-auto', preset: 'creation-corridor-086', protocol: 'gemini' },
  { name: 'corridor-vertex', preset: 'creation-corridor-086', protocol: 'vertex' },
  { name: 'corridor-deepseek', preset: 'creation-corridor-086', protocol: 'deepseek' },
  { name: 'edit-equal', preset: 'meowssiah' },
  { name: 'edit-partial', preset: 'meowssiah' },
  { name: 'edit-clear', preset: 'meowssiah' },
  { name: 'edit-reorder', preset: 'meowssiah' },
  { name: 'edit-reset', preset: 'meowssiah' },
  { name: 'edit-game', preset: 'meowssiah' },
  { name: 'edit-adventure', preset: 'meowssiah', kind: 'adventure' },
  { name: 'edit-love', preset: 'meowssiah', love: true },
];

// Run only inside the isolated browser context, before the assistant reads its preferences.
export async function applyLiteraryOption(name: string) {
  const option = literaryOptions.find(item => item.name === name);
  if (!option) return;
  const { preset } = option;
  const { builtInPresets, resolveStoryPreset } = await import('../../presets/library');
  const { readPresetSettings, savePresetSettings, resetPackage } = await import('../../presets/settings');
  const definition = builtInPresets.find(item => item.id === preset)!;
  const pack = await resolveStoryPreset({ definition });
  const content = (id: string) => pack.entries.find(item => item.identifier === id)!.content;
  const order = pack.entries.map(item => item.identifier);
  let edits: PackageOverride = { version: definition.version, entries: {}, scripts: {} };
  if (preset === 'peinture-1118') {
    const { customSlot, editFixedLength, editOutput, toggleEntry } = await import('../../presets/peintureSettings');
    const id = 'wave-style-custom';
    const slot = customSlot(id, content(id), content(id))!;
    edits = toggleEntry(pack, edits, id, true);
    edits.entries[id].content = slot.replace('合成文风1118，沿江行走。');
    edits = editFixedLength(pack, edits, { mode: 'custom', min: '1234', max: '1678' });
    edits = editOutput(edits, { mode: 'text', unescape: true });
  } else if (preset === 'peinture-1124') {
    const { toggleEntry } = await import('../../presets/peintureSettings');
    const { snapshotScheme, parseScheme, applyScheme } = await import('../../presets/peintureScheme');
    const style = 'wave-style-stream-of-consciousness';
    const layout = toggleEntry(pack, edits, style, true);
    layout.entries[style].content = content(style).replace('当前文风：意识流。', '当前文风：意识流。合成选项1124。');
    layout.entries['custom-river'] = { enabled: true, customRole: 'user', content: '合成布局1124。' };
    order.splice(order.indexOf('chatHistory'), 0, 'custom-river');
    layout.entryOrder = order;
    if (name === 'wave1124-layout') edits = layout;
    else {
      // The old v1 portable scheme lacks layout. A mismatched edition carries it but cannot import it.
      const scheme = snapshotScheme(pack, layout, '合成方案');
      if (name === 'wave1124-legacy') delete scheme.layout;
      if (name === 'wave1124-mismatch') scheme.layout!.version = 'different-edition';
      edits = applyScheme(pack, edits, parseScheme(JSON.parse(JSON.stringify(scheme)))).edits;
    }
  } else if (preset === 'peinture-1203') {
    const { editShieldMode } = await import('../../presets/wave1203/settings');
    const { editOutput } = await import('../../presets/peintureSettings');
    const off = name === 'wave1203-off';
    edits = editShieldMode(edits, off ? 'off' : 'standard');
    edits = editOutput(edits, { mode: off ? 'text' : 'native', unescape: off });
    edits.sampling = { temperature: 0.73, top_p: 0.84 };
  } else if (preset === 'huluhulu-120') {
    edits.entries = {
      'pov-third': { enabled: false }, 'pov-first': { enabled: true },
      'mobile-para': { enabled: false }, 'len-std': { enabled: false }, 'len-short': { enabled: true },
      'slot-guard': { enabled: true, content: '合成深度二。' },
      'slot-ext-b': { enabled: true, content: '合成深度一。' },
    };
  } else if (preset === 'creation-corridor-086') {
    const { corridorPreferences, corridorScript } = await import('../../presets/corridor/config');
    const prefs = corridorPreferences();
    prefs.systemPromptSlot = 1;
    prefs.userInputSlot = 2;
    prefs.systemPromptSlots[1] = '合成系统槽二。';
    prefs.userInputSlots[2] = '合成行动槽三。';
    prefs.textLibraryPromptEnabled = true;
    prefs.toolTransport = name !== 'corridor-slots';
    if (name === 'corridor-required' || name === 'corridor-vertex') prefs.toolChoiceStrategy = 'required';
    if (name === 'corridor-auto') prefs.toolChoiceStrategy = 'auto';
    edits.scriptVariables = { [corridorScript]: prefs };
  } else {
    const { directionId, commentEntry } = await import('../../presets/meowssiah/config');
    const role = '9c015364-9395-46a6-b6dc-fca5637e9f06';
    const view = 'ee33ae12-feea-42fd-98fe-97c995903f11';
    const length = '9fcf4beb-5996-4d01-8490-7332502bc422';
    if (name.startsWith('cat')) {
      if (name === 'cat219-legacy')
        edits.version = (await import('../../presets/meowssiah219/definition')).initialOracle219Version;
      edits.entries = {
        [role]: { content: content(role).replace('|用户：{{user}}|', '|用户：合成旅人|') },
        [view]: { enabled: true },
        [length]: { content: '合成篇幅要求，写够1234字。' },
        [commentEntry]: { enabled: false },
        [directionId]: { content: '合成创作要求，海边。' },
      };
    } else if (name === 'edit-reorder') {
      const a = order.indexOf(length), b = order.indexOf(commentEntry);
      [order[a], order[b]] = [order[b], order[a]];
      edits.entryOrder = order;
    } else {
      const original = content(length);
      edits.entries[length] = { content: name === 'edit-equal' ? original : name === 'edit-clear' ? '' :
        original.replace('1000', '1456') };
      if (name === 'edit-game') {
        const { savePromptOverrides } = await import('../../prompts/overrides');
        savePromptOverrides({ 'identity.fusheng': '合成游戏词条，与文学预设共存。' });
      }
    }
  }
  const settings = readPresetSettings();
  savePresetSettings({ ...settings, enabled: true, selected: preset, packages: { ...settings.packages, [preset]: edits } });
  if (name === 'edit-reset') resetPackage(preset);
}

// Check that the options reached the wire, in addition to comparing the full baseline bytes.
export function verifyLiteraryOptions(read: (name: string) => string) {
  function check(ok: boolean, sample: string) {
    if (!ok) throw Error('文学预设配置未按基线生效：' + sample);
  }
  const standard = read('meowssiah_exploration_regular_v3_openai');
  const length = '要写够1000字';
  const comment = '可选 comment 字段';
  check(standard.includes(length) && standard.indexOf(length) < standard.indexOf(comment), 'meowssiah');
  for (const name of ['edit-equal', 'edit-reset']) check(read(name) === standard, name);
  for (const name of ['edit-partial', 'edit-game', 'edit-adventure', 'edit-love'])
    check(read(name).includes('要写够1456字') && !read(name).includes(length), name);
  check(read('edit-game').includes('合成游戏词条'), 'edit-game');
  check(!read('edit-clear').includes(length) && read('edit-clear').includes(comment), 'edit-clear');
  const reordered = read('edit-reorder');
  check(reordered.includes(comment) && reordered.indexOf(comment) < reordered.indexOf(length), 'edit-reorder');

  const slots = read('wave1118-slots');
  check(slots.includes('1234至1678字') && slots.includes('合成文风1118'), 'wave1118-slots');
  const layout = read('wave1124-layout');
  check(layout.includes('合成选项1124') && layout.includes('合成布局1124'), 'wave1124-layout');
  check(read('wave1124-import') === layout, 'wave1124-import');
  for (const name of ['wave1124-legacy', 'wave1124-mismatch'])
    check(read(name).includes('合成选项1124') && !read(name).includes('合成布局1124'), name);
  const shield = read('wave1203-standard');
  const off = read('wave1203-off');
  check(shield.includes('"name":"actual_content"') && !off.includes('"name":"actual_content"'), 'wave1203-standard');
  const sampling = JSON.parse(off).generationConfig;
  check(sampling.temperature === 0.73 && sampling.topP === 0.84, 'wave1203-off');

  for (const name of ['cat217-menu', 'cat219-menu', 'cat219-legacy'])
    check(['合成旅人', '人称方面', '合成篇幅要求', '合成创作要求'].every(text => read(name).includes(text)), name);
  check(read('cat217-menu').includes('合成纸条217') && !read('cat217-menu').includes(comment), 'cat217-menu');
  check(read('cat219-menu') === read('cat219-legacy'), 'cat219-legacy');

  const hulu = read('hulu-depth');
  const history = '主角阅读了物流企业的公开资料。';
  check(hulu.includes('\u2800') && hulu.includes('intimate first-person perspective') &&
    hulu.includes('TARGET_HAN=1200') && !hulu.includes('MOBILE READABILITY:'), 'hulu-depth');
  check(hulu.includes('合成深度二') && hulu.indexOf('合成深度二') < hulu.lastIndexOf(history) &&
    hulu.lastIndexOf(history) < hulu.indexOf('合成深度一'), 'hulu-depth/history');

  for (const { name } of literaryOptions.filter(item => item.preset === 'creation-corridor-086')) {
    const body = read(name);
    check(body.includes('合成系统槽二') && body.includes('合成行动槽三'), name);
    check(body.includes('output_everything_here') === (name !== 'corridor-slots'), name);
  }
  for (const name of ['corridor-named', 'corridor-deepseek'])
    check(JSON.parse(read(name)).tool_choice.function.name === 'output_everything_here', name);
  // Anthropic forces auto even when the saved selector is required.
  check(JSON.parse(read('corridor-required')).tool_choice.type === 'auto', 'corridor-required');
  check(JSON.parse(read('corridor-auto')).toolConfig.functionCallingConfig.mode === 'AUTO', 'corridor-auto');
  check(JSON.parse(read('corridor-vertex')).toolConfig.functionCallingConfig.mode === 'ANY', 'corridor-vertex');
}

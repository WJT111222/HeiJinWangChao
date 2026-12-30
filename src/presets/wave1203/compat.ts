// Adapt only script interfaces. The checked-in source remains byte-for-byte intact.
const mainId = '86ab574f-a083-4590-944d-88e90585034f';
const consoleId = '2fd98e2e-bd2b-4b18-a720-f52ce74a4a35';
const continuityId = 'f80c9901-cdef-4511-a234-123104501103';

function replaceSection(source: string, first: string, last: string, replacement: string) {
  const start = source.indexOf(first), end = source.indexOf(last, start + first.length);
  if (start < 0 || end < 0 || source.indexOf(first, start + 1) >= 0)
    throw new Error('浪潮脚本适配锚点不匹配');
  return source.slice(0, start) + replacement + '\n\n' + source.slice(end);
}

function replaceOnce(source: string, before: string, after: string) {
  const start = source.indexOf(before);
  if (start < 0 || source.indexOf(before, start + 1) >= 0) throw new Error('浪潮脚本适配锚点不匹配');
  return source.slice(0, start) + after + source.slice(start + before.length);
}

// The v4 draft witness includes the entire adapted module. Preserve its historical bytes
// in the package and bind only the executable reader to the local setting at mount time.
function outputReader(unescape: string) {
  return `function waveOutReadConfig() {
    const saved = getVariables({type:'script'})[WAVE_OUT_STORAGE_KEY] || {};
    WAVE_OUT_STATE.mode = WAVE_OUT_MODES.includes(saved.mode) ? saved.mode : 'auto';
    WAVE_OUT_STATE.unescape = saved.unescape === true;
    return { mode: WAVE_OUT_STATE.mode, unescape: ${unescape} };
}`;
}
const storedReader = outputReader('prefs.unescape === true');

export function waveExecutionSource(script: { id: string; content: string }) {
  return script.id === mainId
    ? replaceOnce(script.content, storedReader, outputReader('WAVE_OUT_STATE.unescape'))
    : script.content;
}

function adaptMain(source: string) {
  let code = replaceSection(source, 'function waveShieldReadConfig() {', 'function waveShieldRandom() {', `function waveShieldReadConfig() {
    const vars = getContext().isGenerating ? getContext().getGenerationScriptVariables() : getVariables({type:'script'});
    const parsed = vars?.[WAVE_SHIELD_STORAGE_KEY] || {};
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : WAVE_SHIELD_DEFAULT.enabled,
      mode: parsed.mode === 'off' ? 'off' : (parsed.mode === 'standard' ? 'standard' : 'deep'),
      headCommentMin: waveShieldClamp(parsed.headCommentMin, 5, 100, WAVE_SHIELD_DEFAULT.headCommentMin),
      headCommentMax: waveShieldClamp(parsed.headCommentMax, 10, 120, WAVE_SHIELD_DEFAULT.headCommentMax),
      turnCommentMin: waveShieldClamp(parsed.turnCommentMin, 3, 60, WAVE_SHIELD_DEFAULT.turnCommentMin),
      turnCommentMax: waveShieldClamp(parsed.turnCommentMax, 6, 80, WAVE_SHIELD_DEFAULT.turnCommentMax),
      charMin: waveShieldClamp(parsed.charMin, 12, 100, WAVE_SHIELD_DEFAULT.charMin),
      charMax: waveShieldClamp(parsed.charMax, 18, 120, WAVE_SHIELD_DEFAULT.charMax),
    };
}
function waveShieldSaveConfig(partial) {
    const next = { ...waveShieldReadConfig(), ...partial };
    insertOrAssignVariables({ [WAVE_SHIELD_STORAGE_KEY]: next }, {type:'script'});
    return next;
}`);
  code = replaceSection(code, 'function waveOutReadConfig() {', 'function waveOutCycleMode() {', `${storedReader}
function waveOutSaveConfig(partial) {
    const next = { ...waveOutReadConfig(), ...partial };
    insertOrAssignVariables({ [WAVE_OUT_STORAGE_KEY]: next }, {type:'script'});
    return waveOutReadConfig();
}`);
  const start = code.indexOf('function waveOutPrepare(body) {');
  const end = code.indexOf('function waveOutRewrite(', start);
  let prepare = replaceOnce(code.slice(start, end),
    '    waveOutReadConfig();\n    const mode = WAVE_OUT_STATE.mode;\n    if (mode === \'off\') return null;',
    `    const prefs = getContext().getGenerationScriptVariables()[WAVE_OUT_STORAGE_KEY] || {};
    const mode = WAVE_OUT_MODES.includes(prefs.mode) ? prefs.mode : 'auto';
    if (mode === 'off') return null;`);
  // Only the two delivery plans use the in-flight generation snapshot.
  for (const plan of [
    "return { mode: 'native', toolName: WAVE_OUT_TOOL, clientToolNames, streaming: body.stream === true, unescape: WAVE_OUT_STATE.unescape };",
    "return { mode: 'text', streaming: body.stream === true, toolName: WAVE_OUT_TOOL, clientToolNames: new Set(), unescape: WAVE_OUT_STATE.unescape };",
  ]) {
    prepare = replaceOnce(prepare, plan, plan.replace('WAVE_OUT_STATE.unescape', 'prefs.unescape === true'));
  }
  return code.slice(0, start) + prepare + code.slice(end);
}

function adaptContinuity(source: string) {
  const start = source.indexOf('if(typeof eventOn');
  if (start < 0 || source.indexOf('if(typeof eventOn', start + 1) >= 0 || !source.trimEnd().endsWith('})();'))
    throw new Error('浪潮历史脚本适配锚点不匹配');
  return source.slice(0, start) + `globalThis.wave1203History = (messages, parallelEnabled) => {
  const prior = [];
  return messages.map(row => {
    if (row.role !== 'assistant') {
      prior.push({ role: row.role, message: row.content });
      return row;
    }
    const text = parallelEnabled ? row.content : removeParallelPage(row.content);
    const content = reconcile(text, prior);
    prior.push({ role: 'assistant', message: content });
    return { ...row, content };
  });
};
})();`;
}

export function adaptWave1203Preset(raw: string) {
  const data = JSON.parse(raw) as { extensions: { tavern_helper: { scripts: Record<string, unknown>[] } } };
  for (const script of data.extensions.tavern_helper.scripts) {
    if (script.id === mainId) script.content = adaptMain(String(script.content));
    else if (script.id === consoleId) script.enabled = false; // The game's editor owns settings.
    else if (script.id === continuityId) {
      script.content = adaptContinuity(String(script.content));
      script.enabled = true;
    }
  }
  return JSON.stringify(data);
}

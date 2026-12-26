import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, sep } from 'node:path';
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';
import controls from '../src/presets/resources/peinture-controls.json' with { type: 'json' };
import type { PromptModule } from '../src/prompts/manifest';
import type { RequestInspection } from '../src/services/ai/inspection';
import { compareNative, wireStats } from '../src/tests/fixtures/nativeBytes';
import { expect, test } from './helpers/test';

const source = '5c408da4584f481e4212388a4a92d9baea9d7c30';
const baseline = new URL('../src/tests/fixtures/native-delivery-baseline.json.br', import.meta.url);
const delivery = 'heijin-native-story-delivery';

test.use({ fixedTime: '2026-10-18T00:00:00.000Z', serviceWorkers: 'block' });

test('原生防截断 Story · 开局及普通回合的实际 OpenAI 工具请求逐字节保持一致', async ({ page }) => {
  await page.addInitScript(({ delivery, mainScript }) => {
    Math.random = () => 0.42;
    let serial = 0;
    Object.defineProperty(crypto, 'randomUUID', { value: () =>
      '7a79229c-0628-438b-a9d7-' + String(++serial).padStart(12, '0') });
    localStorage.setItem('heijin.story-presets.v1', JSON.stringify({ enabled: false, selected: null,
      packages: { [delivery]: { version: '1', entries: {}, scripts: { [mainScript]: { enabled: true } } } } }));
  }, { delivery, mainScript: controls.mainScript });
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.goto('/');
  const samples = await page.evaluate(async delivery => {
    const paths = [
      '/src/presets/tavern/hostState.ts', '/src/services/ai/runtime.ts', '/src/services/ai/client.ts',
      '/src/services/ai/inspection.ts', '/src/services/worldbook/mainWorldview.ts', '/src/domain/worldbook/mainWorldbook.ts',
      '/src/tests/fixtures/talentPrompt.ts', '/src/tests/fixtures/talentAi.ts', '/src/domain/drafts.ts',
      '/src/prompts/loader.ts', '/src/prompts/selection.ts', '/src/prompts/manifest.ts',
    ];
    const [{ startAssistant, captureAssistantPreferences }, { runStageRequest }, { AiClient },
      { requestInspections }, { loadMainWorldview }, { officialResources }, { talentPromptInput },
      { talentAi }, { createTurnDraft }, { readPromptResource }, { moduleActivation }, { promptManifest }] =
      await Promise.all(paths.map(path => import(path)));
    await startAssistant();
    if (captureAssistantPreferences() !== delivery) throw Error('原生防截断未开启');

    const records = [];
    for (const [kind, mode, edition, stream] of [
      ['exploration', 'opening', 'v2', false], ['adventure', 'regular', 'v3', true],
    ] as const) {
      const { config, vault } = talentAi('openai');
      const input = talentPromptInput('story', mode);
      input.state.playMode = kind === 'adventure' ? { kind, cityWorldview: '虚构港城' } : { kind };
      input.draft = createTurnDraft(input.state.saveId, input.state.revision, 'wire', mode, input.userInput);
      input.worldview = await loadMainWorldview(edition);
      const sends: string[] = [];
      const client = new AiClient(async (_: string, init: RequestInit) => {
        if (typeof init.body !== 'string') throw Error('未收到序列化请求体');
        sends.push(init.body);
        return Response.json({}, { status: 401 });
      });
      requestInspections.clear();
      const failure = await runStageRequest(input, config, vault, { stream }, client).catch((e: { code: string }) => e.code);
      const inspections: readonly RequestInspection[] = requestInspections.getSnapshot();
      const [inspection] = inspections;
      if (failure !== 'authorization' || sends.length !== 1 || inspections.length !== 1 || !inspection.scope)
        throw Error(`${kind}/${mode} 请求异常 ${failure} · ${sends.length} 次发送 · ${inspections.length} 条记录`);

      // All comparisons use the untouched transport body. JSON decoding here is for the index alone.
      const [body] = sends;
      const { messages, tools } = JSON.parse(body);
      const resources: readonly string[] = officialResources(edition);
      const books = await Promise.all(resources.map(async id => {
        const text = (await readPromptResource(id)).trim();
        const encoded = JSON.stringify(text).slice(1, -1);
        const message = messages.findIndex((m: { content: string }) => m.content.includes(text));
        return { id, message, count: body.split(encoded).length - 1, offset: body.indexOf(encoded) };
      }));
      const activation = promptManifest.modules.filter((m: PromptModule) =>
        m.applicableStages.includes('story') && m.modes.includes(mode)).map((m: PromptModule) =>
        ({ id: m.id, activation: m.activation, ...moduleActivation(m, { ...input, cotAllowed: false }) }));
      records.push({ delivery, kind, mode, edition, stream, stage: inspection.stage, protocol: inspection.route.protocol,
        model: inspection.route.model, sends: sends.length, modules: inspection.scope.modules, activation, books,
        toolNames: tools.map((t: { function: { name: string } }) => t.function.name), body });
    }
    return records;
  }, delivery);

  const records = Object.fromEntries(samples.map(sample => {
    const { body, kind, mode, edition } = sample;
    expect(sample).toMatchObject({ stage: 'story', protocol: 'openai', toolNames: ['wave_context_reference', 'actual_content'] });
    expect(sample.modules.length).toBeGreaterThan(0);
    expect(sample.books.map(b => [b.message, b.count])).toEqual([[1, 1], [2, 1]]);
    return [`delivery-${kind}-${mode}-${edition}`, { ...sample, ...wireStats(body) }] as const;
  }));
  const candidate = process.env.NATIVE_DELIVERY_CANDIDATE;
  if (candidate) {
    if (!isAbsolute(candidate) || relative(realpathSync(new URL('../', import.meta.url)), realpathSync(dirname(candidate))).split(sep)[0] !== '..')
      throw Error('候选文件需指定仓库外的绝对路径');
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: new URL('../', import.meta.url), encoding: 'utf8' }).trim();
    writeFileSync(candidate, brotliCompressSync(JSON.stringify({ source: head, records })), { flag: 'wx' });
    return;
  }

  const expected = JSON.parse(brotliDecompressSync(readFileSync(baseline)).toString('utf8'));
  expect(expected.source).toBe(source);
  expect(Object.keys(records)).toEqual(Object.keys(expected.records));
  for (const [name, actual] of Object.entries(records)) {
    compareNative(`${name}/story/openai`, expected.records[name], actual);
  }
});

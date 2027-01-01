import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { openWriter, protocols } from '../src/tests/fixtures/literaryRequestScenarios';
import { xiajinId, xiajinTemplates } from '../src/presets/xiajinLiangyuan/config';
import definition from '../src/presets/xiajinLiangyuan/manifest.json' with { type: 'json' };

const routes = [
  ...protocols.map(protocol => ({ protocol, model: protocol === 'deepseek' ? 'deepseek-chat' : protocol + '-fixture' })),
  { protocol: 'openai', model: 'glm-4.6' }, { protocol: 'openai', model: 'qwen-plus' },
] as const;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

// Inspect the POST built by the game at the transport boundary. A synthetic 401
// ends this probe after one request. Full HTTP/SSE turns live in xiajin-liangyuan.
for (const prefill of [false, true]) for (const { protocol, model } of routes) {
  test('夏瑾/梁元 出站 · ' + model + (prefill ? ' 预填充' : ' 非预填充'), async ({ page }, info) => {
    const preset = xiajinId;
    const selection = prefill ? xiajinTemplates.prefill : xiajinTemplates.plain;
    const other = prefill ? xiajinTemplates.plain : xiajinTemplates.prefill;
    const overrides = { version: definition.version, scripts: {}, sampling: { temperature: 0.72, top_p: 0.94 },
      entries: { [selection[0]]: { enabled: true } } };
    await page.addInitScript(settings => localStorage.setItem('heijin.story-presets.v1', JSON.stringify(settings)),
      { selected: preset, enabled: true, packages: { [preset]: overrides } });
    const loaded = await openWriter(page, { preset, name: 'xiajin', mode: 'regular', kind: 'exploration', edition: 'v3', protocol });
    expect(loaded.host).toEqual([]);
    for (const key of selection) expect(loaded.entries?.find(e => e.identifier === key)?.enabled).toBe(true);
    for (const key of other) expect(loaded.entries?.find(e => e.identifier === key)?.enabled).toBe(false);
    const rows = await page.evaluate(async ({ protocol, model, selection, other }) => {
      const paths = ['/src/services/ai/runtime.ts', '/src/services/ai/client.ts', '/src/services/ai/credentials.ts',
        '/src/services/storage/worldbookLibrary.ts', '/src/tests/fixtures/talentPrompt.ts', '/src/tests/fixtures/talentAi.ts',
        '/src/domain/drafts.ts', '/src/services/ai/configuration.ts', '/src/presets/library.ts'];
      const [{ runStageRequest }, { AiClient }, { credentialId }, { WorldbookLibrary }, { talentPromptInput },
        { talentAi }, { createTurnDraft }, { defaultUrls }, { resolveStoryPreset, captureStoryPreset }] =
        await Promise.all(paths.map(path => import(path)));
      const pack = await resolveStoryPreset(captureStoryPreset());
      const template = (id: string) => pack.entries.find((e: { identifier: string }) => e.identifier === id)
        .content.replaceAll('{{user}}', '临海青舟').trim();
      const db = await WorldbookLibrary.open();
      if (!db.ok) throw Error(db.code);
      const samples = [];
      try {
        for (const edition of ['v2', 'v3']) for (const stream of [false, true]) {
          const input = talentPromptInput('story', edition === 'v3' ? 'regular' : 'opening');
          const { config, vault } = talentAi(protocol);
          const [channel] = config.channels;
          channel.baseUrl = /^(glm|qwen)/.test(model) ? 'https://fixture.invalid/v1' : defaultUrls[protocol];
          channel.parameters.maxOutputTokens = 8192;
          channel.parameters.temperature = 0.22;
          config.routes.story.modelId = model;
          if (channel.vertex) channel.vertex.projectId = 'test-project';
          vault.set(credentialId(channel), 'synthetic-fixture');
          const previous = JSON.stringify(config);
          input.userInput = '查阅物流档案甲乙{{getvar::Mj_模块}}';
          input.state.protagonist.name = '临海青舟';
          input.state.locations[input.state.protagonist.locationId].name = '临海码头';
          input.state.npc.scene.name = '临海白帆';
          input.state.organizations.logistics.name = '临海物流企业';
          input.draft = createTurnDraft(input.state.saveId, input.state.revision, 'wire', input.mode, input.userInput);
          input.worldview = await db.library.worldview(edition);
          const probes: string[] = [];
          const calls: { endpoint: string; method?: string; auth: string; body: string }[] = [];
          const client = new AiClient(async (url: string, init: RequestInit) => {
            if (init.method === 'GET' && !init.body) {
              probes.push(new URL(url).pathname);
              return Response.json({ data: [] });
            }
            const headers = new Headers(init.headers);
            const auth = headers.get('authorization')?.startsWith('Bearer ') ? 'Bearer'
              : headers.has('x-api-key') ? 'x-api-key' : headers.has('x-goog-api-key') ? 'x-goog-api-key' : 'missing';
            calls.push({ endpoint: url, method: init.method, auth, body: String(init.body) });
            return Response.json({}, { status: 401 });
          });
          const failure = await runStageRequest(input, config, vault, { stream }, client).catch((e: { code: string }) => e.code);
          const raw = calls[0]?.body ?? '';
          const decoded = raw ? JSON.parse(raw) : {};
          const content: string[] = [];
          JSON.stringify(decoded, (_k, value) => { if (typeof value === 'string') content.push(value); return value; });
          const text = content.join('\n');
          // The entire plain template is also the suffix of the prefill template.
          // Consume the longest full match first so a second standalone copy still fails.
          let remaining = text;
          const candidates = [...selection, ...other].map(template);
          const templates = candidates.map(() => 0);
          for (const [index, value] of [...candidates.entries()].sort((a, b) => b[1].length - a[1].length)) {
            const pieces = remaining.split(value);
            templates[index] = pieces.length - 1;
            remaining = pieces.join('\0');
          }
          samples.push({ edition, stream, failure, probes, count: calls.length, unchanged: previous === JSON.stringify(config),
            templates,
            current: text.split('<reader-request>\n\n' + input.userInput + '\n\n</reader-request>').length - 1,
            inputCount: text.split(input.userInput).length - 1, history: text.includes('主角阅读了物流企业的公开资料。'),
            facts: ['临海青舟', '临海码头', '临海白帆', '临海物流企业'].map(s => text.includes(s)),
            versionHits: text.split(edition === 'v2' ? '｜V2.0' : '｜V3.0').length - 1,
            controls: /{{(?:addvar|newline|setvar|trim|user|char|getvar)\b/i.test(text.replace(input.userInput, '')),
            ...calls[0] });
        }
      } finally { db.library.close(); }
      return samples;
    }, { protocol, model, selection, other });
    const observations = rows.map(({ body, ...row }) => {
      const parameters = JSON.parse(body || '{}');
      for (const key of ['system', 'systemInstruction', 'contents', 'messages']) delete parameters[key];
      return { ...row, model, protocol, prefill, bytes: Buffer.byteLength(body ?? ''), digest: sha(body ?? ''), parameters };
    });
    await writeFile(info.outputPath('wire.json'), JSON.stringify(observations, null, 2));
    for (const { parameters, edition, stream, endpoint, ...row } of observations) {
      expect(row).toMatchObject({ count: 1, method: 'POST', failure: 'authorization', unchanged: true,
        templates: [1, 1, 0, 0], inputCount: 1, current: 1, controls: false, history: edition === 'v3',
        versionHits: 2, facts: [true, true, true, true],
        auth: protocol === 'anthropic' ? 'x-api-key' : protocol === 'gemini' ? 'x-goog-api-key' : 'Bearer' });
      if (protocol === 'gemini' || protocol === 'vertex') {
        expect(endpoint).toContain(model + (stream ? ':streamGenerateContent?alt=sse' : ':generateContent'));
        expect(parameters).toEqual({ generationConfig: { temperature: 0.72, topP: 0.94, maxOutputTokens: 8192,
          frequencyPenalty: 0, presencePenalty: 0 } });
      } else {
        expect(endpoint.endsWith(protocol === 'anthropic' ? '/messages' : '/chat/completions')).toBe(true);
        expect(parameters).toEqual({ model, stream, temperature: 0.72,
          ...(model === 'openai-fixture' ? { max_completion_tokens: 8192 } : { max_tokens: 8192 }),
          ...(protocol !== 'anthropic' && { top_p: 0.94, frequency_penalty: 0, presence_penalty: 0 }) });
      }
    }
  });
}

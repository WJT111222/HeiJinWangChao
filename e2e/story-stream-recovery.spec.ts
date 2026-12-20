import { createServer } from 'node:http';
import type { Socket } from 'node:net';
import { createTurnDraft } from '../src/domain/drafts';
import { partnerAlbum } from '../src/tests/fixtures/partnerAlbum';
import { recoveryActions, recoveryGuide, recoveryNarrative, recoverySummary, recoveryTail, thinkingNonemptyExample, thinkingSelfReferences } from '../src/tests/fixtures/storyRecovery';
import { variableTextEnvelope } from '../src/tests/fixtures/variableReply';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { clock, cmd, nextTurn, stages, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

const narrative = recoveryNarrative.replace(/^【旁白】/u, '');
const complete = `<thinking>独立的创作规划。</thinking>\n<正文>${narrative}</正文>${recoveryTail}`;
const withoutOpenings = complete.replace(/<(?:正文|短期记忆|变量规划|行动选项)>/gu, '');
const planningWithExamples = '独立规划：`<正文>`。<正文>内部示例</正文><短期记忆>内部摘要</短期记忆>。';
const extra = '<短期记忆>另一份摘要</短期记忆><变量规划>{坏 JSON}</变量规划><行动选项>另一份选项</行动选项>'
  + '<变量规划>游离的残尾';
const replies: Record<string, string> = {
  entities: '<接触者>[]</接触者>' + variableTextEnvelope('<命令>\n</命令>'),
  variables: variableTextEnvelope('<命令>\n' + cmd('worldClock', clock(1)) + '\n</命令>'),
  world: JSON.stringify({ worldCommands: [], eventCommands: [], taskCommands: [], visibleHooks: [], unresolved: [] }),
};
const frame = (delta: object, finish_reason?: string) => 'data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\n\n';

for (const [mode, interrupted, wrapped, withTail, toolDelivery, thinking = ''] of [
  ['正常传输', false, false, false, null],
  ['原生断流', true, false, false, null],
  ['防截断模式断流', true, true, false, null],
  ['思考含示例且正常传输附带尾部', false, false, true, null],
  ['思考含示例、缺标签、附带尾部并防截断模式断流', true, true, true, null],
  ['OpenAI 标准流式工具', false, true, false, 'standard'],
  ['OpenAI 流式工具后续身份字段为 null', false, true, false, 'nullable'],
  ['思考包含非空五区块示例且正常传输', false, false, false, null, thinkingNonemptyExample],
  ['思考引用自身标签、缺标签、重复整套并断流', true, true, true, null, thinkingSelfReferences],
] as const) {
  const deliveredNarrative = toolDelivery ? narrative + '街灯照着雨后的石阶。'.repeat(360) : narrative;
  const normal = interrupted ? withoutOpenings : complete.replace(narrative, deliveredNarrative);
  const body = normal.replace('独立的创作规划。',
    thinking ? '\n' + thinking + '\n' : withTail ? planningWithExamples : '独立的创作规划。');
  const repeated = thinking && withTail ? complete.replace(narrative, '第二套不同的正文。') : '';
  const text = body + repeated + (withTail ? extra : '');
  test(mode + '只请求一次正文并结算一次，刷新仍保留四个区块', { tag: wrapped && toolDelivery !== 'standard' ? '@core' : [] }, async ({ page }, info) => {
    const requests: { model: string; stream: boolean; tools: string[] }[] = [];
    let disconnect: Socket | undefined;
    const server = createServer(async (request, response) => {
      response.setHeader('Access-Control-Allow-Origin', '*');
      response.setHeader('Access-Control-Allow-Headers', 'content-type,authorization');
      if (request.method === 'OPTIONS') { response.writeHead(204).end(); return; }
      if (request.method === 'GET') { response.setHeader('Content-Type', 'application/json'); response.end('{"data":[]}'); return; }
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      requests.push({ model: body.model, stream: body.stream, tools: body.tools?.map((tool: { function: { name: string } }) => tool.function.name) ?? [] });
      if (body.model !== 'story') {
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({ choices: [{ message: { content: replies[body.model] }, finish_reason: 'stop' }] }));
        return;
      }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (toolDelivery) {
        const args = JSON.stringify({ content: text });
        const secondEnd = 19 + 3349;
        response.write(frame({ tool_calls: [{ index: 0, id: 'call_story', type: 'function',
          function: { name: 'actual_content', arguments: args.slice(0, 19) } }] }));
        response.write(frame({ tool_calls: [{ index: 0,
          ...(toolDelivery === 'nullable' ? { id: null, type: null } : {}),
          function: { ...(toolDelivery === 'nullable' ? { name: null } : {}), arguments: args.slice(19, secondEnd) } }] }));
        response.write(frame({ tool_calls: [{ index: 0, function: { arguments: args.slice(secondEnd) } }] }));
        response.end(frame({}, 'tool_calls') + 'data: [DONE]\n\n');
        return;
      }
      response.write(frame({ reasoning_content: '供应商原生推理。' }));
      const boundary = text.indexOf('</正文>', text.indexOf(deliveredNarrative)) + '</正文>'.length;
      response.write(frame({ content: text.slice(0, boundary) }));
      if (interrupted) {
        disconnect = response.socket ?? undefined;
        response.write(frame({ content: text.slice(boundary) }));
      } else response.end(frame({ content: text.slice(boundary) }, 'stop') + 'data: [DONE]\n\n');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Mock server has no address');
      const baseUrl = `http://127.0.0.1:${address.port}/v1`;
      if (interrupted) {
        // Disconnect only once the real fetch reader has received the last SSE
        // frame. A TCP close before that point can discard Chromium's queued bytes.
        await page.exposeFunction('disconnectMockStory', () => { disconnect?.end(); });
        await page.addInitScript(({ url, lastText }) => {
          const originalFetch = globalThis.fetch.bind(globalThis);
          globalThis.fetch = async (...args) => {
            const response = await originalFetch(...args);
            const stream = response.body;
            if (response.url !== url || !stream || !response.headers.get('content-type')?.includes('text/event-stream'))
              return response;
            const getReader = stream.getReader.bind(stream);
            Object.defineProperty(stream, 'getReader', { value: () => {
              const reader = getReader(), read = reader.read.bind(reader), decoder = new TextDecoder();
              let received = '', ended = false;
              reader.read = async () => {
                const chunk = await read();
                if (!ended && !chunk.done) {
                  received += decoder.decode(chunk.value, { stream: true });
                  if (received.includes(lastText) && received.endsWith('\n\n')) {
                    ended = true;
                    void (globalThis as typeof globalThis & { disconnectMockStory: () => Promise<void> }).disconnectMockStory();
                  }
                }
                return chunk;
              };
              return reader;
            } });
            return response;
          };
        }, { url: baseUrl + '/chat/completions', lastText: withTail ? '游离的残尾' : '</行动选项>' });
      }
      const original = partnerAlbum({ empty: true });
      original.relationshipMode = 'harem';
      delete original.pureLove;
      const draft = createTurnDraft(original.saveId, original.revision, 'stream-recovery', 'regular', '');
      await page.goto('/prompts/manifest.json');
      await page.evaluate(async ({ baseUrl, wrapped, toolDelivery, entry }) => {
        const paths = ['/src/services/storage/saveRepository.ts', '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts',
          '/src/services/ai/credentials.ts', '/src/presets/settings.ts'];
        const [{ SaveRepository }, { defaultSettings, settingsKey }, { defaultAiConfig, newChannel, saveAiConfig },
          { CredentialVault }, { enableNativeDelivery, savePresetSettings }] = await Promise.all(paths.map(path => import(path)));
        const settings = defaultSettings();
        settings.prompts.minNarrativeChars = 5;
        if (toolDelivery) settings.prompts.maxNarrativeChars = 4200;
        settings.prompts.actionOptions = true;
        settings.runtime.failureAutoRetry = true;
        settings.runtime.streamStory = true;
        localStorage.setItem(settingsKey, JSON.stringify(settings));
        if (wrapped) {
          const selection = { enabled: false, selected: null, packages: {} };
          enableNativeDelivery(selection);
          savePresetSettings(selection);
        }
        const config = defaultAiConfig(), channel = newChannel('openai');
        channel.baseUrl = baseUrl;
        config.channels = [channel];
        config.routes.story = { channelId: channel.id, modelId: 'story' };
        for (const stage of ['entities', 'variables', 'world'])
          config.routes[stage] = { mode: 'independent', channelId: channel.id, modelId: stage };
        saveAiConfig(localStorage, config);
        new CredentialVault(sessionStorage, localStorage).set(channel.id, 'mock-stream-recovery');
        const repo = await SaveRepository.open();
        try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
        finally { repo.close(); }
      }, { wrapped, toolDelivery, entry: { state: original, draft }, baseUrl });
      await page.goto('/#game/' + original.saveId);
      await waitForCommittedTurn(page, 1);
      await nextTurn(page, 2, '在站台核对笔记。');
      const committed = await state(page);
      expect(committed.turnNumber).toBe(2);
      expect(committed.revision).toBe(original.revision + 1);
      expect(committed.journal).toHaveLength(original.journal.length + 1);
      expect(committed.journal.at(-1)?.story).toMatchObject({
        narrative: deliveredNarrative, summary: recoverySummary, variableGuide: recoveryGuide, actionOptions: recoveryActions,
      });
      expect(committed.worldClock).toBe(clock(1));
      const inspections = await page.evaluate(async () => {
        const { stageResponses } = await import('/src/services/ai/stageResponses.ts' as string);
        return stageResponses.getSnapshot().filter((record: { stage: string }) => record.stage === 'story');
      });
      expect(inspections).toHaveLength(1);
      expect(inspections[0]).toMatchObject({ status: 'validated', storyValidated: true, candidateSaved: true });
      expect(inspections[0].text).toBe(text);
      if (thinking) {
        const thoughts = await page.evaluate(async () => {
          const { storyInspections } = await import('/src/services/ai/storyInspection.ts' as string);
          return storyInspections.getSnapshot();
        });
        expect(thoughts).toHaveLength(1);
        expect(thoughts[0]).toMatchObject({ status: 'saved', planning: thinking });
      }
      const diagnostic = inspections[0].diagnostics?.storyStreamRecovery;
      if (toolDelivery) expect(inspections[0].diagnostics?.tavern).toMatchObject({
        calls: 1, complete: true, normalized: 'sse', rawFinish: 'tool_calls',
      });
      if (interrupted) expect(diagnostic).toMatchObject({
        code: 'stream_interrupted', succeeded: true, phase: 'upstream_read', httpStatus: 200, readError: true, readerEof: false, complete: false,
        ...(wrapped ? { fieldPath: 'tavern.upstream.read' } : {}),
      });
      else expect(diagnostic).toBeUndefined();
      expect(diagnostic?.finishReason).toBeUndefined();
      expect(requests.map(request => request.model)).toEqual(stages);
      expect(requests[0]).toMatchObject({ stream: true, tools: wrapped ? ['wave_context_reference', 'actual_content'] : [] });
      await expect(page.getByTestId('story-reader')).toContainText('站台边的雨声渐渐小了');
      await page.reload();
      await waitForCommittedTurn(page, 2);
      expect(await state(page)).toEqual(committed);
      expect(requests.map(request => request.model)).toEqual(stages);
      await info.attach('实际生成请求与断流诊断', { contentType: 'application/json', body: JSON.stringify({
        requests, diagnostic, ...(toolDelivery || thinking ? { tavern: inspections[0].diagnostics?.tavern,
          savedStoryCandidates: inspections.length, turnsCommitted: committed.turnNumber - original.turnNumber,
          revisionDelta: committed.revision - original.revision } : {}),
      }) });
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
}

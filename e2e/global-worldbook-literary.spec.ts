import { expect, test } from './helpers/test';

const presets = ['peinture-1118', 'peinture-1124', 'peinture-1203', 'meowssiah', 'meowssiah-219',
  'huluhulu-120', 'creation-corridor-086'];

for (const preset of presets) {
  test(preset + ' 在实际酒馆脚本执行后保留对应版本双本及玩家世界书', async ({ page }, info) => {
    await page.addInitScript(selected =>
      localStorage.setItem('heijin.story-presets.v1', JSON.stringify({ enabled: true, selected, packages: {} })), preset);
    await page.goto('/');
    const result = await page.evaluate(async () => {
      const paths = [
        '/src/presets/tavern/hostState.ts', '/src/presets/tavern/events.ts', '/src/presets/library.ts',
        '/src/services/ai/runtime.ts', '/src/services/ai/client.ts', '/src/services/ai/credentials.ts',
        '/src/services/storage/worldbookLibrary.ts', '/src/domain/worldbook/mainWorldbook.ts',
        '/src/tests/fixtures/talentPrompt.ts', '/src/tests/fixtures/talentAi.ts', '/src/domain/drafts.ts',
        '/src/prompts/loader.ts', '/src/services/ai/configuration.ts',
      ];
      const [{ startAssistant, assistantView, captureAssistantPreferences }, { tavernEvents }, { builtInPresets },
        { runStageRequest }, { AiClient }, { credentialId }, { WorldbookLibrary }, { officialResources },
        { talentPromptInput }, { talentAi }, { createTurnDraft }, { readPromptResource }, { ProtocolSchema }] =
        await Promise.all(paths.map(path => import(path)));
      await startAssistant();
      const selected = captureAssistantPreferences()?.definition.id;
      const registered = builtInPresets.map((p: { id: string }) => p.id);
      const opened = await WorldbookLibrary.open();
      if (!opened.ok) throw Error(opened.code);
      const lib = opened.library;
      const samples = [];
      const marker = '书库里的一盏灯{{user}}';
      const before: boolean[] = [];
      const listener = tavernEvents.on('generate_after_data', (data: unknown) => {
        before.push(JSON.stringify(data).includes(marker));
      });
      try {
        const created = await lib.createBook('普通书');
        const { bookId, versionId } = created.release;
        const edited = await lib.reviseBook(bookId, { add: [{ entryId: 'lamp', keys: ['物流'], content: marker }] },
          { baseVersionId: versionId });
        if (!edited.ok || !(await lib.setEnabled(bookId, true)).ok) throw Error('普通世界书启用失败');
        for (const protocol of ProtocolSchema.options) {
          const { config, vault } = talentAi(protocol);
          const [channel] = config.channels;
          if (channel.vertex) channel.vertex.projectId = 'test-project';
          vault.set(credentialId(channel), 'synthetic-worldbook-key');
          for (const edition of ['v2', 'v3']) {
            const input = talentPromptInput('story', 'regular');
            input.draft = createTurnDraft(input.state.saveId, input.state.revision, 'wire', input.mode, input.userInput);
            input.worldview = await lib.worldview(edition);
            const books: string[] = await Promise.all(officialResources(edition).map(readPromptResource));
            const wires: string[] = [];
            const client = new AiClient(async (_: string, init: RequestInit) => {
              wires.push(String(init.body));
              return Response.json({}, { status: 401 });
            });
            const failure = await runStageRequest(input, config, vault, { stream: false }, client)
              .catch((error: { code: string }) => error.code);
            const body = wires.join('');
            // Some scripts embed a second serialized JSON document in the tool schema.
            const escape = (text: string) => JSON.stringify(text).slice(1, -1);
            const nested = ['peinture-1118', 'peinture-1203', 'meowssiah-219'].includes(selected);
            const encoded = books.map(book => nested ? escape(escape(book.trim())) : escape(book.trim()));
            // Hulu's bundled script inserts U+2800 into particular words before sending.
            const wire = selected === 'huluhulu-120' ? body.replaceAll('\u2800', '') : body;
            const positions = encoded.map(text => wire.indexOf(text));
            const counts = encoded.map(text => wire.split(text).length - 1);
            samples.push({ protocol, edition, failure, sends: wires.length, positions, counts, marker: body.split(marker).length - 1,
              bytes: new TextEncoder().encode(body).length, versions: body.match(/｜V[23]\.0/g),
              tools: JSON.parse(body || '{}').tools?.length ?? 0 });
          }
        }
      } finally { listener.stop(); lib.close(); }
      return { selected, registered, samples, before, scripts: assistantView.snapshot().map(
        ({ name, status, error }: { name: string; status: string; error?: string }) => ({ name, status, error })) };
    });
    await info.attach('worldbook-wires', { contentType: 'application/json', body: JSON.stringify(result) });
    expect(result.selected).toBe(preset);
    expect(result.registered).toEqual(presets);
    expect(result.samples).toHaveLength(10);
    if (preset.startsWith('meowssiah')) {
      // Both Oracle editions run in their isolated literary session, outside Tavern events.
      expect(result.before).toEqual([]);
      expect(result.samples.every(row => row.tools > 0)).toBe(true);
    } else {
      expect(result.scripts.some((s: { status: string }) => s.status === '已初始化')).toBe(true);
      expect(result.scripts.every((s: { error?: string }) => !s.error)).toBe(true);
      expect(result.before).toEqual(Array(result.samples.length).fill(false));
    }
    for (const row of result.samples) {
      expect(row).toMatchObject({ sends: 1, failure: 'authorization', counts: [1, 1], marker: 1 });
      expect(row.versions).toEqual(Array(2).fill(row.edition === 'v2' ? '｜V2.0' : '｜V3.0'));
      expect(row.positions[0]).toBeLessThan(row.positions[1]);
    }
  });
}

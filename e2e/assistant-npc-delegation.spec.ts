import { data, calls, setup } from './helpers/actionRecovery';
import { ask, askTools, assistantEndpoint, chat, mockAssistant, open, results, type Call, type Wire } from './helpers/assistantActions';
import { replyToModelProbe } from './helpers/modelProbe';
import { expect, test } from './helpers/test';

const question = '把赵念和石磊追加进NPC，删掉苏瑾';
const createNpc = (id: string, name: string) => ({ path: '/npc/' + id, op: 'set', value: {
  name, kind: 'ordinary', aliases: [], skills: [], memories: [], knownInformation: [],
  affinity: 0, relationshipText: '暂无记录', onScene: false,
} });
const zhao = createNpc('zhao', '赵念');
const shi = createNpc('shi', '石磊');
const remove = { path: '/npc/scene', op: 'delete' };
const markdown = [
  '## 人物档案已更新', '', '**已核对存档** [K2]。', '',
  '| 人物 | 操作 |', '| --- | --- |', '| 赵念、石磊 | 新增 |', '| 苏瑾 | 删除 |', '',
  '代码中的引用 `[K2]` 保持原样。', '',
  '<img alt="试验标记" src="https://assistant-actions.mock.invalid/pixel.png">',
].join('\n');
type NativeWire = { messages: { content: string; role: string; tool_call_id?: string }[]; tools?: unknown };

for (const protocol of ['text', 'native'] as const) {
  test('真实委托批量新增与删除，原因回传和 Markdown 展示 · ' + protocol, async ({ page, isMobile }, info) => {
    const requests: NativeWire[] = [];
    const wrong: Call = { id: 'wrong', name: 'variables_edit',
      args: { changes: [shi, { ...zhao, path: '/npc', op: 'push' }, remove] } };
    const correct: Call = { id: 'correct', name: 'variables_edit', args: { changes: [zhao, shi, remove] } };
    await setup(page, true, 30, '苏瑾');
    let textWires: Wire[] = [];
    if (protocol === 'text') {
      textWires = await mockAssistant(page, (_body, round) => round === 1 ? askTools(wrong) : round === 2 ? askTools(correct) : markdown);
    } else {
      await mockAssistant(page, () => { throw new Error('原生工具测试不应该走兼容文本 mock。'); });
      await page.route(assistantEndpoint + '/**', async route => {
        if (await replyToModelProbe(route)) return;
        requests.push(route.request().postDataJSON());
        const call = [wrong, correct][requests.length - 1];
        const message = call ? { content: null, tool_calls: [{ id: call.id, type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.args) } }] } : { content: markdown };
        await route.fulfill({ json: { choices: [{ message, finish_reason: call ? 'tool_calls' : 'stop' }] } });
      });
    }
    const before = await data(page);
    await open(page, isMobile);
    await chat(page).getByLabel('工具协议').selectOption(protocol);
    await ask(page, question);
    const answer = chat(page).locator('.assistant-answer');
    await expect(answer.getByRole('heading', { name: '人物档案已更新' })).toBeVisible();
    await expect(answer.locator('strong')).toHaveText('已核对存档');
    const table = answer.getByRole('table');
    await expect(table.getByRole('columnheader')).toHaveText(['人物', '操作']);
    await expect(table.getByRole('cell')).toHaveText(['赵念、石磊', '新增', '苏瑾', '删除']);
    await expect(answer.locator('code')).toHaveText('[K2]');
    await expect(answer.getByRole('img')).toHaveCount(0);
    await expect(answer.getByRole('button', { name: '[K2]', exact: true })).toHaveCount(1);
    const receipt = (round: number) => protocol === 'text'
      ? results(textWires[round])[0]
      : JSON.parse(requests[round].messages.find(message => message.tool_call_id === [wrong.id, correct.id][round - 1])!.content);
    expect(protocol === 'text' ? textWires : requests).toHaveLength(3);
    expect(receipt(1).operation).toMatchObject({ status: 'failed', changes: [], detail: expect.stringContaining('第 2 项') });
    expect(receipt(1).operation.detail).toContain('/npc');
    expect(receipt(1).operation.detail).toContain('对象表用 set 新增单条');
    expect(receipt(2).operation, receipt(2).operation.detail).toMatchObject({ status: 'applied', changes: expect.arrayContaining([
      expect.objectContaining({ path: '/npc/zhao', after: expect.objectContaining({ name: '赵念' }) }),
      expect.objectContaining({ path: '/npc/shi', after: expect.objectContaining({ name: '石磊' }) }),
      expect.objectContaining({ path: '/npc/scene', before: expect.objectContaining({ name: '苏瑾' }) }),
    ]) });
    const after = await data(page);
    expect(after.state.npc.zhao).toMatchObject({ name: '赵念', identityKey: 'player:zhao' });
    expect(after.state.npc.shi.name).toBe('石磊');
    expect(after.state.npc.scene).toBeUndefined();
    expect(after.state.npc['npc-a']).toEqual(before.state.npc['npc-a']);
    expect(after.state.npcManagementRevision).toBe((before.state.npcManagementRevision ?? 0) + 1);
    expect(after.state.journal).toEqual(before.state.journal);
    expect(after.state.economy).toEqual(before.state.economy);
    expect(await calls(page)).toEqual([]);
    await answer.getByRole('heading').scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('delegation-markdown.png'), scale: 'css', animations: 'disabled' });
    await answer.getByRole('button', { name: '[K2]', exact: true }).click();
    await expect(chat(page).locator('.assistant-source[data-operation="applied"]')).toHaveAttribute('open', '');
    await page.reload();
    await open(page, isMobile);
    await expect(chat(page).locator('.assistant-answer').getByRole('table')).toBeVisible();
  });
}

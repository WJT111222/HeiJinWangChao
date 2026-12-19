export function pureLoveNpcModule(id: string) {
  return id === 'variableGroups.npc_ordinary.init' || id === 'variableGroups.npc_ordinary.update';
}

// Replace only the two stock lines. Preserve any player edits around or between them.
export function pureLoveNpcText(content: string, source: string) {
  const lines = source.split(/\r?\n/);
  const membership = lines.find(line => line.startsWith('后宫专属事实'));
  const children = lines.find(line => line.startsWith('女性成员可写 pregnancy') || line.startsWith('确认已有独立子女 NPC '));
  if (membership) content = content.replaceAll(membership,
    '存档私密设置 haremGenderPreference（仅女性 / 仅男性 / 都接受，缺省仅女性）决定重要成年角色能否新写 privateProfile，不符合则省略，不删除已有档案。');
  if (children) content = content.replaceAll(children, '未成年人无成人私密档案。');
  return content;
}

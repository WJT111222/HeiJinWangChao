import type { GameState } from '../../domain/state';
import { partnerCollection } from './partnerRecords';
import { partnerChoices, partnerDate, partnerLabel } from './partnerVariables';

export function blankRecord(path: string[], basis: GameState) {
  switch (partnerCollection(path)) {
    case 'timeline': return { text: '', occurredAt: null };
    case 'keepsakes': return { name: '', description: '', meaning: '', status: '', obtainedAt: null };
    case 'promises': return { history: [{ content: '', status: 'pending' }] };
    case 'jointPlans': return { history: [{ content: '', status: 'preparing' }] };
    case 'children': return { segment: basis.pureLove!.activeSegmentId ?? '', child: '',
      kinship: 'biological', bornAt: null, visibility: 'player_known' };
  }
}

export function PartnerRecordEditor({ path, basis, value, change }: {
  path: string[]; basis: GameState; value: string; change: (value: string) => void;
}) {
  const row = JSON.parse(value);
  const fields: Record<string, string | null> = row.history?.[0] ?? row;
  return <>
    <strong>新增{partnerLabel(path, basis)}</strong>
    {Object.entries(fields).filter(([key]) => key !== 'visibility').map(([key, current]) => {
      const leaf = [...path, 'new', key];
      const choices = partnerChoices(leaf, basis);
      const date = partnerDate(leaf);
      function update(input: string) {
        fields[key] = date && !input ? null : input;
        change(JSON.stringify(row));
      }
      return <label key={key}>
        {partnerLabel(leaf, basis)}{date && '（选填）'}
        {choices ? (
          <select value={current ?? ''} onChange={e => update(e.target.value)}>
            {(key === 'child' || key === 'segment') && <option value="">请选择</option>}
            {Object.entries(choices).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
          </select>
        ) : date ? (
          <input placeholder={basis.openingTimePending ? '带 UTC 偏移的游戏时间' : basis.worldClock} value={current ?? ''} onChange={e => update(e.target.value)} />
        ) : (
          <textarea rows={2} value={current ?? ''} onChange={e => update(e.target.value)} />
        )}
      </label>;
    })}
    {path[1] === 'children' && <small>仅新增玩家已知的关系。已有未公开记录可在下方单独确认。</small>}
  </>;
}

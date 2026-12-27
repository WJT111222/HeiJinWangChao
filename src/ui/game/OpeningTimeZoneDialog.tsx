import { useRef, useState } from 'react';
import { TimeZoneIdSchema } from '../../domain/cities/international';
import { DataError } from '../../domain/common';
import { isSupportedTimeZone } from '../../domain/localTime';
import { openingTimeZoneEditKind } from '../../domain/openingTimeZoneEdit';
import { AiError } from '../../services/ai/errors';
import type { FailureDiagnostic } from '../../services/ai/failureDiagnostic';
import type { SaveRepository, VariableSnapshot } from '../../services/storage/saveRepository';
import { Dialog } from '../Dialog';
import { useDesktopFeedback } from '../Feedback';
import { CityZoneNotice } from '../creation/CityZoneNotice';
import { ZoneField } from '../creation/InternationalCityFields';
import { sameTimeZone, useCityDefaultTimeZone } from '../creation/useCityDefaultTimeZone';
import './opening-time-zone.css';

function saveMessage(error: unknown) {
  if (error instanceof AiError && error.code === 'concurrency_unavailable') return '当前浏览器无法锁定存档，未修改时区。请在支持跨页锁的浏览器中重试。';
  if (error instanceof DataError) {
    if (error.code === 'STORY_BUSY') return '正在生成或结算，请等待完成后再修改。';
    if (error.code === 'TIME_ZONE') return '请核对时区标识及浏览器支持情况。';
    if (['DRAFT_CONFLICT', 'REVISION_CONFLICT', 'OPENING_TIME'].includes(error.code))
      return '开局状态已经改变，本次修改未保存。请重新读取存档。';
  }
  return '时区未保存，请检查本地存储后重试。';
}

export function OpeningTimeZoneDialog({ repository, basis, diagnostic, busy, appearance, onSaved, onClose }: {
  repository: SaveRepository;
  basis: VariableSnapshot;
  diagnostic?: FailureDiagnostic['openingTime'];
  busy: boolean;
  appearance: 'day' | 'night';
  onSaved: (next: VariableSnapshot) => void;
  onClose: () => void;
}) {
  const { state, draft } = basis;
  const profile = state.openingCityProfile;
  const geography = profile && 'geography' in profile ? profile.geography : undefined;
  const check = useCityDefaultTimeZone(
    geography && state.openingCityId ? { id: state.openingCityId, geography } : undefined,
    JSON.stringify([state.saveId, basis.instance]),
  );
  const { defaultTimeZone, loading, unavailable } = check;
  const current = state.timeZone ?? geography?.timeZone;
  const [input, setInput] = useState(current ?? '');
  const [failure, setFailure] = useState('');
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const zone = input.trim();
  const supported = TimeZoneIdSchema.safeParse(zone).success && isSupportedTimeZone(zone);
  const kind = supported ? openingTimeZoneEditKind(state, zone) : 'none';
  const canSave = !loading && kind !== 'none' && !busy && !saving;
  const usesDefault = !!defaultTimeZone && sameTimeZone(zone, defaultTimeZone);
  const offsets = diagnostic?.reason === 'opening_offset' && diagnostic.savedTimeZone === current
    && diagnostic.expectedOffset && diagnostic.receivedOffset;

  async function save() {
    if (!canSave || lock.current) return;
    lock.current = true;
    setSaving(true);
    try {
      const result = await repository.setOpeningTimeZone(basis, zone);
      onSaved(result);
    } catch (error) {
      lock.current = false;
      setFailure(saveMessage(error));
      setSaving(false);
    }
  }

  function edit(value: string) {
    setFailure('');
    setInput(value);
  }

  const desktop = useDesktopFeedback();
  const actions = (
    <div className="dialog-actions">
      <button type="button" onClick={onClose} disabled={saving}>取消</button>
      <button type="button" className="primary" onClick={() => void save()} disabled={!canSave}>
        {saving ? '保存中…' : unavailable ? '使用当前时区' : '确认修改'}
      </button>
    </div>
  );
  return <Dialog title="检查开局时区" eyebrow="行旅档案 · 开局城市" seal="时" className="opening-zone" small
    tone={appearance === 'day' ? 'paper' : 'ink'} paperPalette
    mobileVariant="sheet" footer={actions} fitVisualViewport closeDisabled={saving} onClose={() => { if (!lock.current) onClose(); }}>
    <div className="opening-zone-city">
      <h3>{profile?.name}</h3>
      <span>{geography?.country.name}{geography?.admin1 && ' · ' + geography.admin1.name}</span>
    </div>
    <dl>
      <div><dt>当前存档时区</dt><dd>{current ?? '尚未指定'}</dd></div>
      {state.timeZone && state.timeZone !== geography?.timeZone &&
        <div><dt>城市记录时区</dt><dd>{geography?.timeZone ?? '尚未指定'}</dd></div>}
      <div><dt>城市默认时区</dt><dd>{defaultTimeZone ?? (loading ? '正在读取…'
        : geography?.source === 'manual' ? '手填城市无默认值' : '无法获取默认时区')}</dd></div>
    </dl>
    {offsets && <p className="zone-offset">按上次开局的存档时区，当日应使用 <b>UTC{diagnostic.expectedOffset}</b>，模型返回了 <b>UTC{diagnostic.receivedOffset}</b>。</p>}
    <fieldset disabled={saving}>
      <ZoneField value={input} change={edit}/>
      {defaultTimeZone && <button type="button" className="zone-restore" onClick={() => edit(defaultTimeZone)}
        disabled={usesDefault || !isSupportedTimeZone(defaultTimeZone)}>恢复默认时区</button>}
    </fieldset>
    <CityZoneNotice check={check} zone={zone} disabled={saving}/>
    {!supported ? <p className="zone-offset">请填写当前浏览器支持的 IANA 时区，例如 Asia/Tokyo 或 UTC。</p>
      : defaultTimeZone && !usesDefault &&
        <p className="zone-offset">当前使用时区 {zone} 与城市默认时区不同。故事时间与夏令时将按自定义时区计算。</p>}
    <p className="zone-impact">{kind === 'repair' ? '仅统一存档中的时区名称，保留已通过的候选。'
      : kind === 'none' && supported && current !== zone ? '当前已使用等价时区，无需修改。'
      : '同步修改开局城市与存档时区。'}{draft?.story && '保留正文、行动和已通过的人物资料。'}
      {kind === 'change' && draft?.story && !draft.useVariableStage && '若正文时间与新时区不符，可启用主角与现场补充时间，或重新生成正文。'}
      {kind === 'change' && (draft?.variables || draft?.inactiveCandidates?.variables || draft?.world || draft?.inactiveCandidates?.world)
        && '原有的主角与现场、场外与网络候选将失效，继续时需重新生成已启用的阶段。'}
      保存不会调用模型，你可以稍后继续开局。</p>
    {failure && <p role="alert">{failure}</p>}
    {desktop && actions}
  </Dialog>;
}

import { useEffect, useState } from 'react';
import type { GameState } from '../../domain/state';
import type { DiaryRepository } from '../../services/storage/diaryRepository';
import { cancelDiary, canCancelDiary, diaryChanged, resumeDiaries, runDiary } from '../../workflows/partnerDiary';
import { dateTime } from '../panels/playerView';
import type { Settings } from '../settings/model';

export interface DiarySource {
  store: DiaryRepository;
  state: GameState;
  instance: string | null;
  settings: Settings;
}
export type DiaryStatus = Awaited<ReturnType<DiaryRepository['status']>>;

// Mounted with the game, never with a tab. Leaving the screen does not cancel a writer for the original save.
export function DiaryBackground({ store, state, instance, settings }: DiarySource) {
  const { saveId, revision } = state;
  const { useWorldStage, timeoutSeconds } = settings.runtime;
  useEffect(() => {
    void resumeDiaries(store, saveId, instance, useWorldStage, timeoutSeconds).catch(diaryChanged);
  }, [store, saveId, instance, revision, useWorldStage, timeoutSeconds]);
  return null;
}

export function DiaryControls({ diary, status, segmentId, onAutomatic }: {
  diary: DiarySource; status: DiaryStatus; segmentId?: string; onAutomatic: (value: boolean) => void;
}) {
  const { store, state, instance, settings } = diary;
  const { saveId } = state;
  const { useWorldStage, timeoutSeconds } = settings.runtime;
  const [savingAutomatic, setSavingAutomatic] = useState<boolean>();
  const [error, setError] = useState('');
  function unavailable() { setError('日记任务暂时不可用，请检查浏览器存储并重新打开存档。'); }

  async function generate() {
    if (!status.target) return;
    setError('');
    const task = await store.manual(saveId, instance, status.target, settings.diaryReferenceTurns);
    diaryChanged();
    if (task) await runDiary(store, task, timeoutSeconds);
  }

  async function retry(job: DiaryStatus['jobs'][number]) {
    setError('');
    const tasks = await store.list(saveId, instance);
    const original = tasks.find(row => row.id === job.id && row.attempt === job.attempt);
    if (original) await runDiary(store, original, timeoutSeconds, true);
    else diaryChanged();
  }

  const active = state.pureLove?.activeSegmentId;
  const jobs = status.jobs.filter(job => !segmentId || job.segmentId === segmentId);
  return <>
    {(!segmentId || segmentId === active) && <div className="diary-actions">
      <label><input type="checkbox" disabled={savingAutomatic !== undefined}
        checked={savingAutomatic ?? status.automatic} onChange={event => {
          const enabled = event.target.checked;
          setError('');
          setSavingAutomatic(enabled);
          void store.setAutomatic(saveId, instance, enabled).then(() => { onAutomatic(enabled); diaryChanged(); }, unavailable)
            .finally(() => setSavingAutomatic(undefined));
        }} />自动写日记</label>
      <button disabled={!status.target} onClick={() => void generate().catch(unavailable)}>手动生成日记</button>
      <small>{status.archived ? '本回合已归档。' : !active ? '暂无现役伴侣档案。' : ''}
        {useWorldStage ? '场外阶段决定何时写日记。' : '场外阶段已关闭，仍可手动生成。'}每篇单独调用一次模型，可继续游玩。</small>
    </div>}
    <div aria-live="polite">
      {jobs.map(job => <div key={job.id} className="diary-job" data-status={job.status}>
        <div><strong>{state.npc[job.npcId]?.name}</strong> · {dateTime(job.at)}
          <p>{job.status === 'failed' ? '生成失败。' + job.error : job.status === 'running' ? '后台生成中' : '等待生成'}</p>
        </div>
        {job.status === 'failed' ? <button onClick={() => void retry(job).catch(unavailable)}>重试日记</button>
          : canCancelDiary(job.id) && <button onClick={() => cancelDiary(job.id)}>取消生成</button>}
      </div>)}
      {error && <p role="alert">{error}</p>}
    </div>
  </>;
}

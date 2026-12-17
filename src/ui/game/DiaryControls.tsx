import { useEffect, useState } from 'react';
import type { GameState } from '../../domain/state';
import type { DiaryRepository } from '../../services/storage/diaryRepository';
import { cancelDiary, canCancelDiary, diaryChanged, observeDiaryWriter, resumeDiaries, runDiary } from '../../workflows/partnerDiary';
import { dateTime } from '../panels/playerView';
import type { Settings } from '../settings/model';

export interface DiarySource {
  store: DiaryRepository;
  state: GameState;
  instance: string | null;
  settings: Settings;
}
export type DiaryStatus = Awaited<ReturnType<DiaryRepository['status']>>;
type DiaryJob = DiaryStatus['jobs'][number];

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
  const [discarding, setDiscarding] = useState<DiaryJob>();
  const [error, setError] = useState('');
  function unavailable() { setError('日记任务暂时不可用，请检查浏览器存储并重新打开存档。'); }

  useEffect(() => {
    const controller = new AbortController();
    for (const job of status.jobs) {
      if (job.status !== 'running' || canCancelDiary(job.id) || (segmentId && job.segmentId !== segmentId)) continue;
      void observeDiaryWriter(store, saveId, instance, job, controller.signal).catch(() => {
        if (!controller.signal.aborted) unavailable();
      });
    }
    return () => controller.abort();
  }, [store, saveId, instance, segmentId, status.jobs]);

  async function generate() {
    if (!status.target) return;
    setError('');
    const task = await store.manual(saveId, instance, status.target, settings.diaryReferenceTurns);
    diaryChanged();
    if (task) await runDiary(store, task, timeoutSeconds);
  }

  async function retry(job: DiaryJob) {
    setError('');
    const tasks = await store.list(saveId, instance);
    const original = tasks.find(row => row.id === job.id && row.attempt === job.attempt);
    if (original) await runDiary(store, original, timeoutSeconds, true);
    else diaryChanged();
  }

  async function discard(job: DiaryJob) {
    setError('');
    await store.discardFailed(saveId, instance, job);
    setDiscarding(undefined);
    diaryChanged();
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
      {jobs.map(job => {
        const confirm = job.status === 'failed' && discarding?.id === job.id && discarding.attempt === job.attempt;
        return <div key={job.id} className="diary-job" data-status={job.status}>
          <div><strong>{state.npc[job.npcId]?.name}</strong> · {dateTime(job.at)}
            <p>{job.status === 'failed' ? '生成失败。' + job.error : job.status === 'running' ? '后台生成中' : '等待生成'}</p>
            {confirm && <span>放弃后无法再用原资料重试。若本回合仍可写日记，可按最新设置手动生成。</span>}
          </div>
          {job.status === 'failed' ? <span className="diary-recovery">
            {confirm ? <>
              <button onClick={() => setDiscarding(undefined)}>保留任务</button>
              <button onClick={() => void discard(job).catch(unavailable)}>确认放弃</button>
            </> : <>
              <button onClick={() => void retry(job).catch(unavailable)}>重试日记</button>
              <button onClick={() => setDiscarding(job)}>放弃任务</button>
            </>}
          </span> : canCancelDiary(job.id) && <button onClick={() => cancelDiary(job.id)}>取消生成</button>}
        </div>;
      })}
      {error && <p role="alert">{error}</p>}
    </div>
  </>;
}

import { useEffect, useState } from 'react';
import type { GameState } from '../../domain/state';
import type { DiaryRepository } from '../../services/storage/diaryRepository';
import { cancelDiary, canCancelDiary, diaryChanged, resumeDiaries, runDiary, watchDiaries } from '../../workflows/partnerDiary';
import { Dialog } from '../Dialog';
import { dateTime } from '../panels/playerView';

type Status = Awaited<ReturnType<DiaryRepository['status']>>;

export function DiaryControls({ store, state, instance, open, worldEnabled, timeoutSeconds, diaryReferenceTurns, onClose }: {
  store: DiaryRepository; state: GameState; instance: string | null; open: boolean;
  worldEnabled: boolean; timeoutSeconds: number; diaryReferenceTurns: number; onClose: () => void;
}) {
  const { saveId, revision } = state;
  const [status, setStatus] = useState<Status>();
  const [savingAutomatic, setSavingAutomatic] = useState<boolean>();
  const [error, setError] = useState('');
  function unavailable() { setError('日记任务暂时不可用，请检查浏览器存储并重新打开存档。'); }

  // Also runs after a refresh. Leaving this screen never cancels a writer for the original save.
  useEffect(() => {
    void resumeDiaries(store, saveId, instance, worldEnabled, timeoutSeconds).catch(unavailable);
  }, [store, saveId, instance, revision, worldEnabled, timeoutSeconds]);

  useEffect(() => {
    if (!open) return;
    let generation = 0;
    const refresh = () => {
      const ticket = ++generation;
      void store.status(saveId, instance, revision).then(value => {
        if (ticket === generation) setStatus(value);
      }, () => { if (ticket === generation) unavailable(); });
    };
    refresh();
    const unsubscribe = watchDiaries(refresh);
    return () => { generation++; unsubscribe(); };
  }, [store, saveId, instance, revision, open]);

  if (!open) return null;
  const segmentId = state.pureLove?.activeSegmentId;
  const active = segmentId && state.pureLove?.segments[segmentId];
  const target = status?.target;
  return <Dialog title="伴侣日记" tone="paper" paperPalette seal="记" mobileVariant="sheet" small onClose={onClose}>
    <label><input type="checkbox" disabled={!status || savingAutomatic !== undefined}
      checked={savingAutomatic ?? status?.automatic ?? state.pureLove?.autoDiary !== false}
      onChange={event => {
        const enabled = event.target.checked;
        setSavingAutomatic(enabled);
        void store.setAutomatic(saveId, instance, enabled).then(() => {
          setStatus(current => current && { ...current, automatic: enabled });
          diaryChanged();
        }, unavailable).finally(() => setSavingAutomatic(undefined));
      }} />自动写日记</label>
    <p>由场外阶段决定何时写日记。每篇单独调用一次模型，后台生成期间可继续游玩。</p>
    {!worldEnabled && <p>场外阶段已关闭，仍可手动生成。</p>}
    <p>{active ? state.npc[active.npcId]?.name : '暂无现役伴侣档案'}{status?.archived && ' · 本回合已归档'}</p>
    <button disabled={!target} onClick={() => {
      if (!target) return;
      void store.manual(saveId, instance, target, diaryReferenceTurns).then(task => {
        diaryChanged();
        if (task) return runDiary(store, task, timeoutSeconds);
      }).catch(unavailable);
    }}>手动生成日记</button>
    <div aria-live="polite">
      {status?.jobs.map(job => <article key={job.id} className="entry">
        <p>{state.npc[job.npcId]?.name} · {dateTime(job.at)}</p>
        {job.status === 'failed' ? <>
          <p>生成失败。{job.error}</p>
          <button onClick={() => void runDiary(store, job, timeoutSeconds, true).catch(unavailable)}>重试日记</button>
        </> : <>
          <p>{job.status === 'running' ? '生成中' : '等待生成'}</p>
          {canCancelDiary(job.id) && <button onClick={() => cancelDiary(job.id)}>取消生成</button>}
        </>}
      </article>)}
      {error && <p role="alert">{error}</p>}
    </div>
  </Dialog>;
}

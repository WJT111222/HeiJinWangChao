import type { GameState } from '../../domain/state';
import { updateStages } from '../../domain/updateSettlement';
import { SkippedUpdates, updateStageNames } from './RejectedUpdates';

export function SettlementNotice({ settlement }: { settlement: GameState['journal'][number]['settlement'] }) {
  if (!settlement) return null;
  const skipped = updateStages.flatMap(stage => settlement[stage]?.skipped ?? []);
  const warnings = updateStages.some(stage => settlement[stage]?.formatWarning);
  const deferred = settlement.deferred ?? 0;
  const systemTaskIssues = settlement.systemTaskIssues ?? [];
  if (!skipped.length && !deferred && !warnings && !systemTaskIssues.length) return null;
  return <details className="readout">
    <summary>本回合已结算{skipped.length ? `，跳过 ${skipped.length} 项更新` : ''}{deferred ? `，${deferred} 个到期阶段待处理` : ''}{systemTaskIssues.length ? `，${systemTaskIssues.length} 个系统任务待结算` : ''}</summary>
      <SkippedUpdates skipped={skipped} settled />
      {systemTaskIssues.map(issue => <p key={issue.taskId}>系统任务 {issue.taskId} · {issue.message}</p>)}
      {updateStages.map(stage => settlement[stage] && <p key={stage}>{updateStageNames[stage]}已应用 {settlement[stage].accepted} 项</p>)}
      {deferred > 0 && <p>待处理阶段保留原定时间和已有入场安排。</p>}
      {warnings && <p>模型的规划或说明格式不完整，可执行命令已单独检查。</p>}
  </details>;
}

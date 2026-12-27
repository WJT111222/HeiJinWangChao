import { useSyncExternalStore } from 'react';
import type { AiTask } from '../../services/ai/configuration';
import { creationCompletionNames } from '../../services/ai/creationObservation';
import { stageResponses } from '../../services/ai/stageResponses';
import { StageResponseContent } from '../game/StageResponsesPanel';
import { ContextInspection, TokenStatistics } from './ContextInspection';
import type { usePromptInspector } from './usePromptInspector';

export const stages: Record<AiTask, string> = {
  story: '正文生成',
  entities: '人物与实体', variables: '主角与现场',
  world: '场外与网络',
  memory: '记忆维护（独立任务）',
};

function CreationResponse({ id, label }: { id: string; label: string }) {
  const responses = useSyncExternalStore(stageResponses.subscribe, stageResponses.getSnapshot);
  const record = responses.find(item => item.stage === 'creation' && item.id === id);
  return <details>
    <summary>查看创角补全响应</summary>
    {record ? <StageResponseContent record={record} label={label} /> : <p>本次响应已从临时缓存移除。</p>}
  </details>;
}

export function PromptRequestInspection({
  view, setView, preview, previewKey, route, safe,
  actual, availableRecords, hasStageRecord, setRequestId,
  recordCreation, changeCreationRecording, clearRequests,
}: ReturnType<typeof usePromptInspector>['inspection']) {
  return (
    <section aria-label="上下文与统计" className="inspector-context">
      <h5>上下文与统计</h5>
      <label>
        数据来源
        <select value={view} onChange={(event) => setView(event.target.value)}>
          <option value="preview">组装预览（未发送）</option>
          <option value="actual">实际请求快照</option>
        </select>
      </label>
      {view === 'preview' ? (
        <>
          <p>
            模型路由：{safe(route.channelName)} / {safe(route.model)} {route.protocol}
          </p>
          <p>组装预览不会调用 API；没有实际使用量。</p>
          <TokenStatistics statistics={preview?.ok ? preview.statistics : undefined} />
          {preview?.ok ? (
            <ContextInspection
              key={previewKey}
              messages={preview.prompt.messages}
              modules={preview.prompt.modules}
              statistics={preview.statistics}
              contentRedacted={preview.contentRedacted}
            />
          ) : (
            <p className="notice">
              {preview
                ? preview.reason
                : '请先选择真实存档并主动组装预览；变量/世界需要合法已选正文草稿。'}
            </p>
          )}
        </>
      ) : (
        <>
          <p>
            只记录客户端真实发送尝试的脱敏副本，不代表服务已收到或游戏已结算。最多保留本会话内存中的
            12 条，刷新即清空。
          </p>
          {!hasStageRecord && actual?.scope?.kind !== 'system-shop' && actual?.scope?.kind !== 'creation' && (
            <p className="notice">
              此阶段/模式没有实际请求快照。正文、变量和世界支持手动生成；不会用组装预览冒充发送。
            </p>
          )}
          <p>记忆维护快照在选择请求中独立标识，不属于四阶段或开局/普通回合预览。</p>
          <label><input type="checkbox" checked={recordCreation} onChange={event => changeCreationRecording(event.target.checked)} />记录创角补全请求与响应</label>
          <label>
            选择请求
            <select
              value={actual?.id ?? ''}
              onChange={(event) => setRequestId(event.target.value)}
            >
              <option value="">选择真实请求</option>
              {availableRecords.map((record) => (
                <option key={record.id} value={record.id}>
                  {record.scope
                    ? record.scope.kind === 'creation' ? `创角补全 · ${creationCompletionNames[record.scope.creationKind]}`
                      : record.scope.kind === 'system-shop' ? '系统商城刷新' : record.scope.kind === 'memory' ? `记忆维护 ${record.scope.memoryTask}` : `${record.scope.mode} ${record.stage === 'imagePrompt' ? '生图提示词' : record.stage === 'theater' ? '小剧场' : record.stage === 'phone' ? '手机私聊' : stages[record.stage]}`
                    : '连接测试（非游戏阶段）'}{' '}
                  · {record.createdAt} · {record.status}
                </option>
              ))}
            </select>
          </label>
          <button onClick={clearRequests}>
            清空内存请求记录
          </button>
          <TokenStatistics statistics={actual?.statistics} />
          {actual && (
            <div>
              <p>
                路由：{safe(actual.route.channelName)} / {safe(actual.route.model)} /{' '}
                {actual.route.protocol}
              </p>
              <p>
                {actual.scope
                  ? actual.scope.kind === 'creation' ? `创角补全 · ${creationCompletionNames[actual.scope.creationKind]}`
                    : actual.scope.kind === 'system-shop' ? `系统商城刷新 / 存档版本 ${actual.scope.revision}` : actual.scope.kind === 'memory' ? `记忆维护 / ${actual.scope.memoryTask} / 存档版本 ${actual.scope.revision}` : `${actual.scope.mode} / ${actual.stage === 'imagePrompt' ? '生图提示词' : actual.stage === 'theater' ? '小剧场' : actual.stage === 'phone' ? '手机私聊' : stages[actual.stage]} / 存档版本 ${actual.scope.revision}`
                  : '连接测试；没有游戏阶段或模块组装'}
              </p>
              <p>
                状态：
                {actual.status === 'received'
                  ? '收到完整文本响应（不代表候选校验或正式提交）'
                  : actual.status === 'pending'
                    ? '发送尝试进行中'
                    : `请求失败：${actual.errorCode}`}
              </p>
              {actual.presetSampling && <ul aria-label="预设采样参数">
                {actual.presetSampling.map((item) => (
                  <li key={item.field}>
                    {item.field} · 预设 {item.desired} · {'sent' in item ? `已发送 ${item.sent}` :
                      `未发送（${{ known_capability: '已知模型限制', remembered_rejection: '该路由此前明确拒绝', channel_setting: '渠道设置关闭' }[item.omission]}）`}
                  </li>
                ))}
              </ul>}
              <ol>
                {actual.scope?.modules.map((item) => (
                  <li key={item.id}>
                    {item.order} · {item.id}{item.customized ? ' · 已自定义' : ''} · {item.role} · {item.characters} 字符 · 估算 ≈{' '}
                    {item.estimatedTokens} Token
                  </li>
                ))}
              </ol>
              {actual.scope?.memoryTask === 'memory.npc_summarize' ? <p className="notice">NPC私人维护仅展示模块结构与用量，不在此界面开放人物身份或私人请求正文。</p> : <ContextInspection
                key={actual.id}
                messages={actual.messages}
                body={actual.body}
                modules={actual.scope?.modules ?? []}
                statistics={actual.statistics}
                contentRedacted={actual.contentRedacted}
              />}
              {actual.scope?.kind === 'creation' && <CreationResponse key={`creation-response-${actual.id}`} id={actual.scope.responseId}
                label={creationCompletionNames[actual.scope.creationKind]} />}
            </div>
          )}
        </>
      )}
    </section>
  );
}

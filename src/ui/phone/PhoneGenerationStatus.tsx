const labels = {
  private: '对方正在输入…',
  group: 'AI 正在生成群聊回复…',
  invite: 'AI 正在生成入群回应…',
  book: 'AI 正在生成新帖子…',
  local: '正在保存群聊变更…',
};

export type PhoneOperationKind = keyof typeof labels;

export function PhoneGenerationStatus({ kind, cancel }: { kind: PhoneOperationKind; cancel?: () => void }) {
  return (
    <div className="ph-generation">
      <span role="status">
        <span className="ph-generation-indicator" aria-hidden="true" />
        {labels[kind]}
      </span>
      {cancel && <button type="button" onClick={cancel}>{kind === 'invite' ? '取消请求' : '取消发送'}</button>}
    </div>
  );
}

import { useState } from 'react';
import type { StageResponse } from '../../services/ai/stageResponses';

export function FailedBookResponse({ response, linked }: { response?: StageResponse; linked: boolean }) {
  const [copied, setCopied] = useState<boolean>();
  const [open, setOpen] = useState(false);
  const primary = response?.text || response?.wireBody;
  const unavailable = !linked ? '操作在本地失败，未关联到模型请求。'
    : !response ? '这次请求的原文已从本页临时记录中淘汰。'
    : response.wireState === 'reading' ? '正在读取这次响应已收到的内容…'
    : response.wireState === 'complete' ? '已收到供应商响应，没有可安全显示的诊断片段。'
    : '未收到可查看的响应正文。';
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <details className="failed-book-response" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>查看报错原文</summary>
      {open && <>
        {!primary && <p>{unavailable}</p>}
        {response?.wireState === 'partial' && <p>只收到部分供应商响应。</p>}
        {(response?.wireState === 'limited' || response?.truncated) && <p>原文超过本页记录上限，以下为保留部分。</p>}
        {primary && <button type="button" onClick={() => void copy(primary)}>复制报错原文</button>}
        {copied !== undefined && <p role="status">{copied ? '已复制报错原文' : '复制失败，请检查浏览器剪贴板权限'}</p>}
        {response?.text && <>
          <p>模型输出</p>
          <pre className="response-code" tabIndex={0} aria-label="模型输出原文">{response.text}</pre>
        </>}
        {response?.wireBody && <>
          <p>供应商响应诊断</p>
          {response.text && <button type="button" onClick={() => void copy(response.wireBody!)}>复制供应商响应诊断</button>}
          <pre className="response-code" tabIndex={0} aria-label="供应商响应诊断">{response.wireBody}</pre>
        </>}
      </>}
    </details>
  );
}

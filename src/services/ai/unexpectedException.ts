import { z } from 'zod';

export const unexpectedExceptionSchema = z.strictObject({
  name: z.enum(['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'URIError', 'DOMException', 'Error', 'ThrownValue']),
  summary: z.enum([
    'AbortSignal.any is not a function',
    'AbortSignal.timeout is not a function',
    'AbortSignal is not defined',
    '浏览器 API 调用失败',
    '引用了未定义的值',
    '值超出允许范围',
    '语法解析失败',
    'URI 编解码失败',
    '浏览器操作失败',
    '应用运行异常',
    '抛出了非 Error 值',
  ]),
});

export function unexpectedException(error: unknown): z.infer<typeof unexpectedExceptionSchema> {
  // Do not copy any part of an untrusted exception into diagnostics. A failed
  // fetch, parser or preset can include arbitrary provider data in its message.
  if (error instanceof TypeError) {
    const api = /^(?:undefined is not a function \(evaluating ['"])?AbortSignal\.(any|timeout)(?: is not a function(?:$|[. (])|\()/.exec(error.message)?.[1];
    return { name: 'TypeError', summary: api === 'any' ? 'AbortSignal.any is not a function'
      : api === 'timeout' ? 'AbortSignal.timeout is not a function' : '浏览器 API 调用失败' };
  }
  if (error instanceof ReferenceError) return { name: 'ReferenceError', summary: ['AbortSignal is not defined', "Can't find variable: AbortSignal"].includes(error.message)
    ? 'AbortSignal is not defined' : '引用了未定义的值' };
  if (error instanceof RangeError) return { name: 'RangeError', summary: '值超出允许范围' };
  if (error instanceof SyntaxError) return { name: 'SyntaxError', summary: '语法解析失败' };
  if (error instanceof URIError) return { name: 'URIError', summary: 'URI 编解码失败' };
  if (typeof DOMException === 'function' && error instanceof DOMException) return { name: 'DOMException', summary: '浏览器操作失败' };
  if (error instanceof Error) return { name: 'Error', summary: '应用运行异常' };
  return { name: 'ThrownValue', summary: '抛出了非 Error 值' };
}

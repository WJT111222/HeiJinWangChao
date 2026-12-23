import { marked, type Token, type Tokens } from 'marked';
import { Fragment, type ReactNode } from 'react';

type Citation = (text: string) => ReactNode;

function nodes(tokens: Token[], cite: Citation): ReactNode {
  return tokens.map((token, index) => <Fragment key={index}>{node(token, cite)}</Fragment>);
}

function children(token: Token & { tokens?: Token[]; text?: string }, cite: Citation) {
  return token.tokens ? nodes(token.tokens, cite) : cite(token.text ?? token.raw);
}

function node(token: Token, cite: Citation): ReactNode {
  switch (token.type) {
    case 'space': return null;
    case 'br': return <br />;
    case 'hr': return <hr />;
    case 'heading': {
      const heading = token as Tokens.Heading;
      // The dialog and its sections have their own headings ahead of the reply.
      const Heading = (['h3', 'h4', 'h5', 'h6'] as const)[Math.min(heading.depth - 1, 3)];
      return <Heading>{children(heading, cite)}</Heading>;
    }
    case 'paragraph': return <p>{children(token, cite)}</p>;
    case 'strong': return <strong>{children(token, cite)}</strong>;
    case 'em': return <em>{children(token, cite)}</em>;
    case 'del': return <del>{children(token, cite)}</del>;
    case 'text': return children(token, cite);
    case 'escape': return (token as Tokens.Escape).text;
    case 'codespan': return <code>{(token as Tokens.Codespan).text}</code>;
    case 'code': return <pre><code>{(token as Tokens.Code).text}</code></pre>;
    case 'blockquote': return <blockquote>{children(token, cite)}</blockquote>;
    case 'list': {
      const list = token as Tokens.List;
      const items = list.items.map((item, index) => <li key={index}>{children(item, cite)}</li>);
      return list.ordered ? <ol start={Number(list.start)}>{items}</ol> : <ul>{items}</ul>;
    }
    case 'table': {
      const table = token as Tokens.Table;
      return <div className="fs-table-scroll" tabIndex={0} role="region" aria-label="回答中的表格">
        <table>
          <thead><tr>{table.header.map((cell, index) =>
            <th key={index} scope="col" style={{ textAlign: cell.align ?? undefined }}>{nodes(cell.tokens, cite)}</th>)}</tr></thead>
          <tbody>{table.rows.map((row, index) => <tr key={index}>{row.map((cell, column) =>
            <td key={column} style={{ textAlign: cell.align ?? undefined }}>{nodes(cell.tokens, cite)}</td>)}</tr>)}</tbody>
        </table>
      </div>;
    }
    case 'link': {
      const link = token as Tokens.Link;
      const label = children(link, text => text);
      // No relative navigation into game routes, custom schemes or credentials in URLs.
      try {
        const url = new URL(link.href);
        if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password)
          return <a href={url.href} target="_blank" rel="noopener noreferrer">{label}</a>;
      } catch { /* Leave the label readable for unsupported URLs. */ }
      return label;
    }
    case 'image': return (token as Tokens.Image).text;
    // Model HTML remains inert text, including during streaming.
    default: return token.raw;
  }
}

export function AnswerMarkdown({ answer, cite }: { answer: string; cite: Citation }) {
  // Use the GFM lexer only. Every element is created by React, never by the model.
  return <div className="assistant-answer">{nodes(marked.lexer(answer, { gfm: true }), cite)}</div>;
}

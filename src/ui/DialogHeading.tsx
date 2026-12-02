import type { ReactNode, Ref } from 'react';
import './dialog-heading.css';

/** Shared title treatment for native dialogs, archive readers and inline sheets. */
export function DialogHeading({ title, titleId, headingRef, tabIndex, seal, eyebrow, subtitle, children, className = '', level = 2 }: {
  title: string;
  titleId?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  tabIndex?: number;
  seal: string;
  eyebrow: string;
  subtitle?: ReactNode;
  children?: ReactNode;
  className?: string;
  level?: 2 | 3 | 4;
}) {
  const Heading = level === 2 ? 'h2' : level === 3 ? 'h3' : 'h4';
  return <header className={'dialog-heading ' + className}>
    <span className="dialog-seal seal" aria-hidden="true">{seal}</span>
    <div className="dialog-title ar-title">
      <span className="eyebrow" aria-hidden="true">{eyebrow}</span>
      <Heading id={titleId} ref={headingRef} tabIndex={tabIndex}>{title}</Heading>
      {subtitle && <span className="dialog-subtitle sub">{subtitle}</span>}
    </div>
    {children}
  </header>;
}

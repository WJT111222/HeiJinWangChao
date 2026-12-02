import { DialogHeading } from './DialogHeading';
/** One shared archive chrome for nonmodal readers and the stable settings dialog. */
export interface ArchiveHeading {
 title:string;seal:string;subtitle:string;eyebrow?:string;index?:number;total?:number;
}
export function ArchiveHeader({title,seal,subtitle,eyebrow,index=1,total=10,titleId,onClose,closeLabel='关闭资料界面'}:ArchiveHeading&{titleId:string;onClose:()=>void;closeLabel?:string}) {
 return <DialogHeading className="ar-head" title={title} titleId={titleId} seal={seal} subtitle={subtitle}
   eyebrow={eyebrow ?? `WORLD ARCHIVE · ${String(index).padStart(2,'0')} / ${String(total).padStart(2,'0')}`}>
   <span className="esc" aria-hidden="true">ESC</span><button type="button" className="ar-close dialog-close" aria-label={closeLabel} onClick={onClose}>关闭 ×</button>
 </DialogHeading>;
}

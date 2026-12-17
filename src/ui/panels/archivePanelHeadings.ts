import type { PanelName } from './Panels';

type ArchivePanelName = PanelName | '人物档案' | '经济与资产';

export const archivePanelHeadings: Record<ArchivePanelName, {
  seal: string;
  desktopSeal?: string;
  subtitle: string | ((protagonistName: string) => string);
}> = {
  NPC: { seal: '人', subtitle: '人物名录' },
  势力组织: { seal: '势', subtitle: '势力与机构' },
  我的势力: { seal: '盟', subtitle: '主角的主势力' },
  后宫: { seal: '家', subtitle: '成员与家庭' },
  伴侣: { seal: '伴', subtitle: '相处与生活' },
  地图: { seal: '图', subtitle: '地点层级' },
  物品栏: { seal: '物', subtitle: '随身与仓储' },
  世界事件: { seal: '事', subtitle: '进行中的事' },
  历史时间轴: { seal: '史', subtitle: '已发生的事' },
  记忆: { seal: '忆', subtitle: '主角的记忆' },
  人物档案: { seal: '人', desktopSeal: '档', subtitle: name => `主角 · ${name}` },
  经济与资产: { seal: '财', subtitle: '现金、收入与资产' },
};

export function desktopArchiveHeading(name: ArchivePanelName, protagonistName: string) {
  const { seal, desktopSeal, subtitle } = archivePanelHeadings[name];
  return {
    seal: desktopSeal ?? seal,
    subtitle: typeof subtitle === 'string' ? subtitle : subtitle(protagonistName),
  };
}

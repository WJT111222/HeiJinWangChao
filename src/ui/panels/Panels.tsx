import type { ListRemovalControls } from '../game/useListRemoval';
import { HaremPanel } from './HaremPanel';
import { WorldEventsPanel } from './WorldEventsPanel';
import { MapPanel } from './MapPanel';
import { OrganizationPanel } from './OrganizationPanel';
import { FactionPanel } from './FactionPanel';
import type { ArchiveLinks } from './OrganizationPanel';
import type { PlayerView } from './playerView';
import { InventoryPanel } from './InventoryPanel';
import { HistoryPanel } from './HistoryPanel';
import { MemoryPanel } from './MemoryPanel';
import { NpcPanel } from './NpcPanel';
import type { HaremGenderPreference } from '../../domain/harem/schema';
import type { NpcManagement } from './NpcPanel';

// 右侧世界资料栏、手机世界资料目录与历史回看共用这一顺序：先人与势力，再地图、物品，其余在后。
export const panelNames = [
  'NPC',
  '势力组织',
  '我的势力',
  '后宫',
  '地图',
  '物品栏',
  '世界事件',
  '历史时间轴',
  '记忆',
] as const;
export type PanelName = (typeof panelNames)[number];
export function Panels({ name, view, onOpenHistory, npcManagement, initialId, links, removal, onPreferenceChange, preferenceSaving, preferenceNotice }: { name: PanelName; view: PlayerView; onOpenHistory?:()=>void; npcManagement?: NpcManagement; removal?: ListRemovalControls; initialId?: string; links?: ArchiveLinks; onPreferenceChange?: (preference: HaremGenderPreference) => void; preferenceSaving?: boolean; preferenceNotice?: string }) {
  if (name === '后宫') return <HaremPanel view={view} management={npcManagement} onPreferenceChange={onPreferenceChange} preferenceSaving={preferenceSaving} preferenceNotice={preferenceNotice}/>;
  if (name === 'NPC') return <NpcPanel view={view} management={npcManagement} removal={removal} initialId={initialId} onOpenOrganization={links?.organization} />;
  if (name === '势力组织') return <OrganizationPanel view={view} initialId={initialId} links={links}/>;
  if (name === '我的势力') return <FactionPanel view={view} links={links}/>;
  if (name === '地图') return <MapPanel view={view} mobile initialId={initialId} removal={removal} onNpc={id=>links?.npc(id)} onEvent={id=>links?.event(id)} />;
  if (name === '物品栏') return <InventoryPanel view={view} initialId={initialId} removal={removal} />;
  if (name === '世界事件') return <WorldEventsPanel view={view} links={links} onOpenHistory={onOpenHistory} initialId={initialId}/>;
  if (name === '历史时间轴') return <HistoryPanel view={view} />;
  return <MemoryPanel view={view} />;
}

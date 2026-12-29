import { useRef, useState } from 'react';
import type { PanelName } from '../panels/Panels';
import type { HistoryUiState } from '../panels/HistoryPanel';
import type { MemoryUiState } from '../panels/MemoryPanel';
import type { WorldEventsUiState } from '../panels/WorldEventsPanel';
import { mapProjection, type MapUiState, type Place } from '../panels/mapView';
import type { ChangeTarget } from './turnChanges';

type LinkedPanel = 'NPC' | '势力组织' | '世界事件';
type ArchiveTarget = { panel: LinkedPanel | '地图' | '物品栏'; id: string; fromPartner?: boolean };

/** 同一次游戏挂载内保留各档案的阅读位置、选中项和返回焦点。 */
export function useArchiveNavigation() {
  const [archiveTarget, setArchiveTarget] = useState<ArchiveTarget>();
  const archiveReading = useRef<{
    events?: WorldEventsUiState;
    history?: HistoryUiState;
    memory?: MemoryUiState;
    map?: MapUiState;
  }>({});
  const changeOpener = useRef<HTMLElement | null>(null);
  const archiveSelection = useRef<Partial<Record<'NPC' | '势力组织' | '物品栏', string>>>({});
  const [panel, setPanel] = useState<PanelName | '人物档案' | '经济与资产' | '小剧场' | '手机' | '系统'>();
  const fromPartner = panel === '地图' && archiveTarget?.fromPartner;

  function openArchive(panel: LinkedPanel, id: string) {
    if (panel !== '世界事件') archiveSelection.current[panel] = id;
    setArchiveTarget({ panel, id });
    setPanel(panel);
  }

  function closeArchive() {
    setPanel(fromPartner ? '伴侣' : undefined);
    setArchiveTarget(undefined);
  }

  function clearArchiveTarget() {
    changeOpener.current = null;
    setArchiveTarget(undefined);
  }

  function openPhoneNpc(id: string) {
    changeOpener.current = document.querySelector('[data-phone-entry]');
    openArchive('NPC', id);
  }

  function archiveFocus(fallback: () => HTMLElement | null) {
    return changeOpener.current?.isConnected ? changeOpener.current : fallback();
  }

  function navigateChange(target: ChangeTarget, partnerMap: boolean, compactSidebars: boolean,
    locations: readonly Place[], locationId: string) {
    changeOpener.current = compactSidebars
      ? document.querySelector<HTMLButtonElement>('.chg-btn')
      : document.activeElement as HTMLElement | null;
    if (target.panel === 'NPC' || target.panel === '势力组织' || target.panel === '世界事件') {
      if (target.id) return openArchive(target.panel, target.id);
      if (target.panel === '世界事件') archiveReading.current.events = undefined;
      if (target.panel === 'NPC') archiveSelection.current.NPC = undefined;
      setArchiveTarget(undefined);
      setPanel(target.panel);
      return;
    }

    setArchiveTarget(undefined);
    if (target.panel === '物品栏') {
      archiveSelection.current['物品栏'] = target.id;
      if (target.id) setArchiveTarget({ panel: '物品栏', id: target.id });
    }
    if (target.panel === '地图' && target.id) {
      const projection = mapProjection(locations, locationId);
      const path = projection.path(target.id);
      const limits: Record<string, number> = {};
      for (const place of path) {
        const up = projection.parent.get(place.id);
        const siblings = up ? projection.children.get(up) ?? [] : projection.roots;
        limits[up ?? '__roots__'] = Math.max(50, siblings.findIndex(p => p.id === place.id) + 1);
      }
      archiveReading.current.map = { selected: target.id, expanded: path.map(p => p.id), query: '', limits };
      setArchiveTarget({ panel: '地图', id: target.id, fromPartner: partnerMap });
      if (partnerMap) changeOpener.current = null;
    }
    if (target.panel === '历史时间轴') {
      archiveReading.current.history = {
        tab: target.id ? 'chronicles' : 'records', selected: target.id, query: '', year: 'all', page: 0, groupPages: {},
      };
    }
    if (target.panel === '记忆') {
      archiveReading.current.memory = {
        level: target.level ?? 'immediate', query: '', memoryQuery: '', page: 0, sourceIds: [], sourcePage: 0,
      };
    }
    setPanel(target.panel);
  }

  return {
    panel, setPanel, archiveTarget, setArchiveTarget, archiveReading, archiveSelection, fromPartner,
    openArchive, closeArchive, clearArchiveTarget, openPhoneNpc, archiveFocus, navigateChange,
  };
}

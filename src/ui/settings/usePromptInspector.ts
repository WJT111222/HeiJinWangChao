import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { browserPromptOrder, movePromptOrder, projectPromptOrder, savePromptOrder } from '../../prompts/order';
import { promptOverrides, subscribePromptOverrides } from '../../prompts/overrides';
import { previewRoute, type StagePreview } from '../../prompts/preview';
import { comparePromptModes, selectPromptModules } from '../../prompts/selection';
import { presetSettingsKey } from '../../presets/settings';
import type { MainWorldview } from '../../domain/worldbook/mainWorldbook';
import type { AiStage } from '../../services/ai/configuration';
import { browserCredentials } from '../../services/ai/credentials';
import { creationInspectionEnabled, requestInspections, redactInspection, setCreationInspectionEnabled } from '../../services/ai/inspection';
import { stageResponses } from '../../services/ai/stageResponses';
import {
  inspectorConfiguration, inspectorRequests, prepareInspectorPreviews, redactStagePreviews, shopPromptPreview,
} from '../../services/prompt/promptInspectorState';
import type { SaveRepository } from '../../services/storage/saveRepository';
import { WorldbookLibrary } from '../../services/storage/worldbookLibrary';
import type { Settings } from './model';
import { copyPromptText } from './promptInspectorOutput';
import { listenForMode } from './TavernAssistant';
import { watchWorldbookChanges } from './worldbookChanges';

function initialOrder() {
  try {
    return { orders: browserPromptOrder(), error: '' };
  } catch {
    return {
      orders: {},
      error: '排序配置损坏或无法读取；未覆盖原数据，请主动恢复默认或重新保存合法排序。',
    };
  }
}
function currentPresetSettings() {
  try { return localStorage.getItem(presetSettingsKey); } catch { return null; }
}

export function usePromptInspector({
  settings, savedSettings, presetOwnsWriting, repository, activeSaveId, currentSaveId, currentRevision, onOrderDirtyChange,
}: {
  settings: Settings;
  savedSettings: Settings;
  presetOwnsWriting: boolean;
  onOrderDirtyChange?: (value: boolean) => void;
  repository?: SaveRepository;
  activeSaveId?: string;
  currentSaveId?: string;
  currentRevision?: string;
}) {
  const [initial] = useState(initialOrder);
  const overrides = useSyncExternalStore(subscribePromptOverrides, promptOverrides, promptOverrides);
  const presetConfiguration = useSyncExternalStore(listenForMode, currentPresetSettings);
  const [worldbookRevision, setWorldbookRevision] = useState(0);
  const [orders, setOrders] = useState(initial.orders);
  const [dirty, setDirty] = useState(false);
  useLayoutEffect(() => { onOrderDirtyChange?.(dirty); }, [dirty, onOrderDirtyChange]);
  const [notice, setNotice] = useState(initial.error);
  const [stage, setStage] = useState<AiStage>('story');
  const [mode, setMode] = useState<'opening' | 'regular'>('opening');
  const [domains, setDomains] = useState<string[]>([]);
  const [page, setPage] = useState<'list' | 'read' | 'advanced' | 'assembled'>(currentSaveId ? 'assembled' : 'list');
  // Keep disclosure state once opened, without building the advanced view on every library visit.
  const [advancedOpened, setAdvancedOpened] = useState(false);
  function showAdvanced() {
    setAdvancedOpened(true);
    setPage('advanced');
  }
  const [saves, setSaves] = useState<Awaited<ReturnType<SaveRepository['list']>>>([]);
  const [saveId, setSaveId] = useState(activeSaveId ?? '');
  const [previews, setPreviews] = useState<Partial<Record<AiStage, StagePreview>>>({});
  const [shopPreview, setShopPreview] = useState<{ saveId: string; result?: Awaited<ReturnType<typeof shopPromptPreview>> }>();
  const [shopSelected, setShopSelected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState('preview');
  const [requestId, setRequestId] = useState('');
  const [recordCreation, setRecordCreation] = useState(creationInspectionEnabled);
  const generation = useRef(0);
  const records = useSyncExternalStore(
    requestInspections.subscribe,
    requestInspections.getSnapshot,
  );
  const secrets = browserCredentials();
  const config = inspectorConfiguration();
  const route = previewRoute(config, stage);
  const [flags, setFlags] = useState<Pick<MainWorldview, 'edition' | 'official'>>();
  const selectedSave = page === 'assembled' ? currentSaveId : saveId;
  useEffect(() => {
    let ticket = 0;
    async function refresh() {
      const current = ++ticket;
      const opened = await WorldbookLibrary.open();
      if (!opened.ok) {
        if (current === ticket) {
          setFlags(undefined);
          setNotice(opened.code === 'blocked' || opened.code === 'outdated' ? opened.message : '世界书库不可用，无法确认官方开关。');
        }
        return;
      }
      try {
        const result = await opened.library.shelf();
        const edition = selectedSave && repository ? await repository.readOfficialEdition(selectedSave) : undefined;
        if (current === ticket) {
          setFlags(result.ok ? { official: result.official, edition } : undefined);
          if (!result.ok) setNotice(result.code === 'outdated' ? result.message : '世界书配置读取失败，请在世界书页面检查书库。');
        }
      } catch {
        if (current === ticket) {
          setFlags(undefined);
          setNotice('当前存档的世界书版本读取失败，请重新选择存档。');
        }
      } finally { opened.library.close(); }
    }
    void refresh();
    const stop = watchWorldbookChanges(() => {
      generation.current++;
      setBusy(false);
      setPreviews({});
      setWorldbookRevision(value => value + 1);
      void refresh();
    });
    return () => { ticket++; stop(); };
  }, [repository, selectedSave]);
  const preview = previews[stage];
  const selectedBooks = preview?.ok && preview.prompt.official
    ? { official: preview.prompt.official, edition: preview.prompt.edition } : flags;
  const selectionInput = { worldview: selectedBooks && { ...selectedBooks, books: [] }, stage, mode, settings, domains, cotAllowed: route.cotAllowed };
  const selected = selectPromptModules(selectionInput);
  const modeDifference = comparePromptModes(selectionInput);
  const effective = projectPromptOrder(orders, selected);
  const ordered = [...selected].sort(
    (a, b) => (effective[a.id] ?? a.defaultOrder) - (effective[b.id] ?? b.defaultOrder),
  );
  const selectedShop = shopSelected && !!shopPreview && currentSaveId === shopPreview.saveId;
  const { stageRecords, shopRecords, availableRecords, actual } = inspectorRequests(
    records, { stage, mode, selectedSave, saveId, requestId },
  );
  const safe = <T>(value: T) => redactInspection(value, secrets);
  useEffect(() => {
    let disposed = false;
    if (repository)
      repository
        .list()
        .then((list) => {
          if (!disposed) {
            const readable = list.filter(save => save.status === 'readable');
            setSaves(readable);
            setSaveId((current) => current || readable[0]?.saveId || '');
          }
        })
        .catch(() => {
          if (!disposed) setNotice('存档列表读取失败，未修改任何存档。');
        });
    return () => {
      disposed = true;
      generation.current++;
    };
  }, [repository]);
  function invalidate() {
    generation.current++;
    setPreviews({});
    setBusy(false);
    setRequestId('');
  }
  async function assemble(live = false) {
    const target = live ? currentSaveId : saveId;
    if (!repository || !target) {
      setNotice('没有已选存档，无法组装游戏上下文。仍可浏览模块原文与固定顺序。');
      return;
    }
    const ticket = ++generation.current;
    setPreviews({});
    if (live) setShopPreview(undefined);
    setBusy(true);
    setNotice('正在读取存档并组装预览，不发送模型请求。');
    const captured = structuredClone({
      settings: live ? savedSettings : settings, mode, domains, orders, config: inspectorConfiguration(),
    });
    try {
      const loaded = await repository.loadGame(target);
      if (live && loaded.state.system) {
        const result = await shopPromptPreview(loaded.state).catch(() => undefined);
        if (ticket !== generation.current) return;
        setShopPreview({ saveId: target, result });
      }
      const { actualMode, result } = await prepareInspectorPreviews(repository, target, loaded, captured, live);
      if (ticket !== generation.current) return;
      if (live) setMode(actualMode);
      setPreviews(redactStagePreviews(result));
      setNotice('预览已组装；未发送 API 请求、未执行回合、未写入正式存档。');
    } catch {
      if (ticket === generation.current) setNotice('预览无法读取合法存档或设置；原数据未被修改。');
    } finally {
      if (ticket === generation.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (page === 'assembled') void assemble(true);
    else setBusy(false);
    return () => { generation.current++; };
    // Only a new saved basis triggers reassembly; progress and selected stage reuse the result.
  }, [page, currentSaveId, currentRevision, savedSettings, overrides, worldbookRevision, presetOwnsWriting, presetConfiguration]);
  function openRecentRequest() {
    const record = selectedShop ? shopRecords[0] : records.find(item => item.stage === stage && item.scope?.kind === 'stage' && item.scope.saveId === currentSaveId);
    setSaveId(currentSaveId ?? '');
    if (record?.scope) setMode(record.scope.mode);
    setRequestId(record?.id ?? '');
    setView('actual');
    showAdvanced();
  }
  function move(id: string, direction: number) {
    const item = ordered.find((entry) => entry.id === id)!;
    const peers = ordered.filter(
      (entry) => entry.reorderable && entry.orderGroup === item.orderGroup,
    );
    const other = peers[peers.findIndex((entry) => entry.id === id) + direction];
    if (!other) return;
    try {
      setOrders(movePromptOrder(orders, id, other.id));
      setDirty(true);
      invalidate();
      setNotice('合法排序尚未保存；切换阶段/模式会保留此编辑。');
    } catch {
      setNotice('排序不合法，固定模块和跨组交换已拒绝。');
    }
  }
  function saveOrder(reset = false) {
    try {
      const next = reset ? {} : orders;
      savePromptOrder(localStorage, next);
      setOrders(next);
      setDirty(false);
      invalidate();
      setNotice(
        reset ? '已恢复并保存默认排序。' : '排序已独立保存，后续阶段请求及重新预览会应用。',
      );
    } catch {
      setNotice('排序保存失败，原配置未被覆盖。');
    }
  }
  function changeCreationRecording(enabled: boolean) {
    try { setCreationInspectionEnabled(enabled); } catch { return; }
    setRecordCreation(enabled);
    if (!enabled) {
      requestInspections.clearCreation();
      stageResponses.clearCreation();
    }
  }
  function clearRequests() {
    requestInspections.clear();
    stageResponses.clearCreation();
    setRequestId('');
  }

  return {
    overrides, flags, notice, setNotice, page, setPage, advancedOpened, showAdvanced,
    stage, busy, preview, safe, invalidate,
    copy: (text: string) => copyPromptText(text, setNotice),
    order: { selectionInput, modeDifference, ordered, effective, dirty, move, saveOrder },
    assembly: {
      shopPreview, selectedShop, openRecentRequest, hasShopRecord: shopRecords.length > 0,
      selectShop: () => setShopSelected(true),
      selectStage(value: AiStage) { setShopSelected(false); setStage(value); },
    },
    advanced: {
      mode, domains, saves, saveId, previews, assemble: () => assemble(),
      selectStage(value: AiStage) { setStage(value); setRequestId(''); },
      selectMode(value: typeof mode) { setMode(value); invalidate(); },
      selectSave(value: string) { setSaveId(value); invalidate(); },
      selectDomain(domain: string, checked: boolean) {
        setDomains(checked ? [...domains, domain] : domains.filter(value => value !== domain));
        invalidate();
      },
    },
    inspection: {
      view, setView, preview, previewKey: `preview-${generation.current}-${stage}`, route, safe,
      actual, availableRecords, hasStageRecord: stageRecords.length > 0, setRequestId,
      recordCreation, changeCreationRecording, clearRequests,
    },
  };
}

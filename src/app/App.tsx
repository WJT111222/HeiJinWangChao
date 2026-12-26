import { FaultNotice } from '../ui/assistant/FaultNotice';
import { FaultContext, useFaultInbox } from '../ui/assistant/faultInbox';
import type { ReadHost } from '../assistant/session';
import { AssistantEntry } from '../ui/assistant/AssistantEntry';
import { ActiveAssistant, useAssistantProfile } from '../ui/assistant/useAssistantProfile';
import { MusicProvider } from '../ui/music/MusicProvider';
import { MusicHeaderActions, MusicToggle } from '../ui/music/MusicToggle';
import { authorizeHistoryStart } from '../ui/history/authorize';
import {GlobalFeedback} from '../ui/GlobalFeedback';
import { canAcceptNpcView } from '../ui/game/npcManagement';
import type { HaremGenderPreference } from '../domain/harem/schema';
import type { TheaterLeaveGuard } from '../ui/game/TheaterPanel';
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { WorkflowView } from '../assistant/readContext';
import type { AssistantScope } from '../assistant/threads';
import { DataError, IdSchema } from '../domain/common';
import type { GameState } from '../domain/state';
import type { TurnDraft } from '../domain/drafts';
import { maxBackupEntries } from '../services/storage/backup';
import { flushSync } from 'react-dom';
import { SaveRepository, type VariableSnapshot } from '../services/storage/saveRepository';
import { openSaveDatabase, saveDatabaseOpenMessage } from '../services/storage/saveDatabaseOpen';
import type { SaveDatabaseOpenDiagnostic, SaveDatabaseUpgradeDiagnostic } from '../services/storage/saveDatabaseOpen';
import type { StoragePersistence } from '../services/storage/storagePersistence';
import { imageChange } from '../services/images/library';
import { theaterChangeKey } from '../services/storage/theaters';
import { readDocument, writeDocument } from '../services/local/documents';
import { loadCompanionProfile, companionProfileKey } from '../services/local/companionProfile';
import type { CompanionProfile } from '../services/local/companionProfile';
import { CreationWizard } from '../ui/creation/CreationWizard';
import { creationEdition } from '../ui/creation/useCreationCompletion';
import { clearCreationDraft, copyLegacyDraft, readCreationDraft } from '../ui/creation/draftStorage';
import { CreationSchema, creationKey, newCreation, createProfileSave } from '../ui/creation/model';
import type { Creation } from '../ui/creation/model';
import type { ConfigTarget } from '../services/ai/configDiagnostic';
import { SettingsPanel } from '../ui/settings/SettingsPanel';
import { PlayerInstructionsEditor } from '../ui/settings/PlayerInstructionsEditor';
import { PresetEditorLauncher } from '../ui/settings/PresetEditorLauncher';
import { UnsavedAiChanges } from '../ui/settings/UnsavedAiChanges';
import { SettingsSchema, defaultSettings, settingsKey, mergeSettingsChanges } from '../ui/settings/model';
import { useAppearance } from './useAppearance';
import type { Settings } from '../ui/settings/model';
import type { StoryDifficulty } from '../ui/settings/storyDifficulty';
import { MobileHomeScreen } from '../ui/home/MobileHomeScreen';
import { HomeScreen } from '../ui/home/HomeScreen';
import { SaveDatabaseOpenDiagnostics, SaveDatabaseOpenNotice } from '../ui/home/SaveDatabaseOpenNotice';
import { useRawSaveExport } from '../ui/home/useRawSaveExport';
import { BackupImportDialog } from '../ui/home/BackupImportDialog';
import type { ImportedBackup } from '../ui/home/BackupImportDialog';
import { canShareFile, shareFile, useBackupExport } from '../ui/home/useBackupExport';
import { backupReminderCount, backupStatus, forgetBackup, recordBackup, useBackupStatusVersion } from '../ui/home/backupStatus';
import { dateTime } from '../ui/panels/playerView';
import { SaveCard } from '../ui/SaveCard';
import { rawSaveHistoryNotice, saveKeyText } from '../services/storage/saveManagement';
import { Feedback, useDesktopFeedback } from '../ui/Feedback';
import { SuggestionFeedback } from '../ui/feedback/FeedbackForms';
import { ArchivePanel } from '../ui/ArchivePanel';
import { Dialog, Empty } from '../ui/Dialog';
import { PRODUCT_VERSION } from './product';
import { MobileReadingMenu } from './MobileReadingMenu';
import { useGameViewport } from './useGameViewport';
import { authorizeOpening } from '../ui/game/openingStart';
import type { OpeningStart } from '../ui/game/openingStart';
import { NoticeDialog, NoticeLinks } from '../ui/notices/Notices';
import { useNotices } from '../ui/notices/useNotices';

// Start both reads at the click, before rendering the game underneath the dialog.
// A failed chunk is local to this launch. An unavailable local database still allows chat.
async function loadAssistant(refresh: ReturnType<typeof useAssistantProfile>['refresh']) {
  try {
    const [ui] = await Promise.all([import('../ui/assistant/AssistantDialog'), refresh()]);
    return ui.AssistantDialog;
  } catch { return null; }
}

type AssistantLaunch = ReturnType<typeof loadAssistant>;
function AssistantHost({ launch, ...props }: Parameters<typeof import('../ui/assistant/AssistantDialog').AssistantDialog>[0] & {
  launch: AssistantLaunch;
}) {
  const [Panel, setPanel] = useState<Awaited<AssistantLaunch>>();
  useEffect(() => {
    let active = true;
    void launch.then(result => { if (active) setPanel(() => result); });
    return () => { active = false; };
  }, [launch]);
  if (Panel) return <Panel {...props} />;
  return <Dialog title="智能助手" closeLabel="关闭智能助手" small mobileVariant="sheet" onClose={props.onClose}>
    <p role="status">{Panel === null ? '助手暂时无法加载，请检查网络后重新打开。' : '正在打开助手…'}</p>
  </Dialog>;
}

const HistorySaves = lazy(() => import('../ui/history/HistorySaves').then(module => ({ default: module.HistorySaves })));
const GameScreen = lazy(() =>
  import('../ui/game/GameScreen').then((module) => ({ default: module.GameScreen })),
);

type SaveSummary = Awaited<ReturnType<SaveRepository['list']>>[number];
type SaveListAuthorization = { repository: SaveRepository; controller: AbortController };
const selectedKey = 'heijin.selected.v1';
const listFailure = '存档列表暂时无法访问，请检查浏览器存储权限后重试。原始数据未修改。';
const saveDeleted = '存档及关联草稿、提交回执已删除。';
const listFailureAfterDelete = '存档已删除，存档列表暂时无法刷新，请检查浏览器存储权限后重试。';
const staleListDelete = '请先刷新存档列表，读取成功后才能删除存档。';
const staleDeleteConfirmation = '此删除确认已失效。请关闭确认框，再从最新列表选择要删除的存档。';
const loadFailure = '无法读取此存档。存档可能已删除、版本较新或数据损坏，原始数据未被修改。可用「导出原始数据」保留存档和草稿，供恢复使用。';

function SaveReadFailureActions({ repository, saveId, onReport }: { repository: SaveRepository; saveId: string; onReport: () => void }) {
  const { exporting, notice, exportRaw } = useRawSaveExport(repository, saveId);
  return <>
    <button disabled={exporting} onClick={() => void exportRaw()}>{exporting ? '正在导出…' : '导出原始数据'}</button>
    <button onClick={onReport}>上报读档问题</button>
    {notice && <p role="status">{notice}</p>}
  </>;
}
function orderedSaves(items: SaveSummary[]) {
  return [...items].sort((a, b) => (Date.parse(b.updatedAt ?? '') || 0) - (Date.parse(a.updatedAt ?? '') || 0));
}
function bootstrap() {
  const warnings: string[] = [];
  let settings = defaultSettings();
  let form = newCreation();
  let hasDraft = false;
  let legacyDraft = false;
  let selected = '';
  try {
    settings = readDocument(localStorage, settingsKey, SettingsSchema) ?? settings;
  } catch {
    warnings.push('本地设置无法读取，当前使用默认偏好；原数据未被覆盖。');
  }
  try {
    const saved = readCreationDraft(localStorage);
    if (saved) {
      form = saved.form;
      legacyDraft = saved.legacy;
      hasDraft = true;
    }
  } catch {
    warnings.push('创角草稿无法读取；开始新游戏会建立新的填写草稿。');
  }
  try {
    selected = readDocument(localStorage, selectedKey, IdSchema) ?? '';
  } catch {
    /* 可重新选择存档。 */
  }
  return { settings, form, hasDraft, legacyDraft, selected, warning: warnings.join(' ') };
}
export function App({ storagePersistence }: { storagePersistence?: Promise<StoragePersistence> } = {}) {
  const desktopUi = useDesktopFeedback();
  const notices = useNotices();
  const [initial] = useState(bootstrap);
  const [repository, setRepository] = useState<SaveRepository>();
  const [openRequest, setOpenRequest] = useState(0);
  const [databaseOpenError, setDatabaseOpenError] = useState<string>();
  const [databaseOpenDiagnostics, setDatabaseOpenDiagnostics] = useState<SaveDatabaseOpenDiagnostic[]>([]);
  const [persistence, setPersistence] = useState<StoragePersistence>();
  useEffect(() => {
    let active = true;
    void storagePersistence?.then(result => { if (active) setPersistence(result); });
    return () => { active = false; };
  }, [storagePersistence]);
  const [route, setRoute] = useState(window.location.hash);
  const gameRoute = route.startsWith('#game/');
  const shell = useGameViewport(gameRoute);
  const [saves, setSaves] = useState<SaveSummary[]>([]);
  const [settings, setSettings] = useState(initial.settings);
  useEffect(() => {
    function syncSettings(event: StorageEvent) {
      if (event.storageArea !== localStorage || event.key !== settingsKey) return;
      try {
        const next = readDocument(localStorage, settingsKey, SettingsSchema);
        if (next) setSettings(next);
      } catch { /* Existing settings remain visible. Memory dispatch independently verifies storage. */ }
    }
    window.addEventListener('storage', syncSettings);
    return () => window.removeEventListener('storage', syncSettings);
  }, []);
  const appearance = useAppearance(settings.display.appearance);
  const [form, setForm] = useState(initial.form);
  const [hasDraft, setHasDraft] = useState(initial.hasDraft);
  const [creationWizardKey, setCreationWizardKey] = useState(initial.form.saveId);
  const [selected, setSelected] = useState(initial.selected);
  const [loaded, setLoaded] = useState<{
    state: GameState;
    draft?: TurnDraft;
    companionProfile?: CompanionProfile;
    undoGeneration?: number;
    /** 读档时的存档实例身份（导入备份后才有），人物管理据此证明操作的是同一条时间线。 */
    instance?: string;
  }>();
  const faults = useFaultInbox(JSON.stringify([route, loaded?.state.createdAt, loaded?.instance, loaded?.undoGeneration]), settings);
  const storageFailure = useEffectEvent((failure: unknown) => faults.failure('storage', failure));
  const [error, setError] = useState(initial.warning);
  useEffect(() => {
    if (!initial.legacyDraft) return;
    try {
      copyLegacyDraft(localStorage, initial.form);
    } catch {
      setError('已载入旧创角草稿，但新版副本未保存。请先关闭旧标签页，检查存储空间或权限后再编辑保存。');
    }
  }, [initial]);
  const [listError, setListError] = useState('');
  const [listAuthorization, setListAuthorization] = useState<SaveListAuthorization>();
  const listRequest = useRef(0);
  const listForDeletion = useRef<SaveListAuthorization>(undefined);
  const listReady = Boolean(listAuthorization && listAuthorization.repository === repository);
  const [saveReportOpen, setSaveReportOpen] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [saveNotice, setSaveNotice] = useState('');
  const listErrorMessage = listError && (saveNotice === saveDeleted ? listFailureAfterDelete : listError);
  const listWarning = listErrorMessage && (saves.length ? `${listErrorMessage}以下是上次读取到的存档。` : listErrorMessage);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const openingStart = useRef<OpeningStart | undefined>(undefined);
  const navigationRevision = useRef(0);
  const theaterLeave = useRef<TheaterLeaveGuard | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // Capture only the owner at launch. A route or instance change unmounts the old
  // dialog immediately, even if its code is still loading or a reply is streaming.
  const workflowView = useRef<WorkflowView | undefined>(undefined);
  const assistantProfile = useAssistantProfile();
  const [panel, setAssistant] = useState<{ scope: AssistantScope; launch: AssistantLaunch }>();
  const assistant = panel?.scope;
  const assistantVisible = assistant === null
    ? !gameRoute && route !== '#create'
    : assistant && loaded && gameRoute && assistant.saveId === loaded.state.saveId &&
      assistant.createdAt === loaded.state.createdAt && assistant.instance === loaded.instance;
  useEffect(() => {
    if (assistant !== undefined && !assistantVisible) setAssistant(undefined);
  }, [assistant, assistantVisible]);
  function openAssistant() {
    setMenuOpen(false);
    const scope = gameRoute && loaded
      ? { saveId: loaded.state.saveId, createdAt: loaded.state.createdAt, instance: loaded.instance }
      : null;
    setAssistant({ scope, launch: loadAssistant(assistantProfile.refresh) });
  }
  const [immersive, setImmersive] = useState(false);
  useEffect(() => {
    setImmersive(false);
    setMenuOpen(false);
  }, [route]);
  function leaveReading() {
    setImmersive(false);
    requestAnimationFrame(() => mobileMenuToggle.current?.focus({ preventScroll: true }));
  }
  const [settingsTarget, setSettingsTarget] = useState<ConfigTarget>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [playerInstructionsOpen, setPlayerInstructionsOpen] = useState(false);
  const [localSettingsDirty, setLocalSettingsDirty] = useState(false);
  const [aiSettingsDirty, setAiSettingsDirty] = useState(false);
  const [variablesDirty,setVariablesDirty] = useState(false);
  const [worldbookDirty, setWorldbookDirty] = useState(false);
  const [summarySettingsDirty, setSummarySettingsDirty] = useState(false);
  const settingsDestination=useRef<(()=>void)|undefined>(undefined);
  const settingsOpenedFromMenu = useRef(false);
  const mobileMenuToggle = useRef<HTMLButtonElement>(null);
  const [confirmSettingsClose, setConfirmSettingsClose] = useState(false);
  const [historySaveId, setHistorySaveId] = useState<string>();
  const [deleteConfirmation, setDeleteConfirmation] = useState<{ save: SaveSummary; authorization: SaveListAuthorization }>();
  const deleting = deleteConfirmation?.save;
  const confirmationReady = listReady && deleteConfirmation?.authorization === listAuthorization;
  const confirmationNotice = [deleteError, confirmationReady ? '' : listReady ? staleDeleteConfirmation : staleListDelete].filter(Boolean).join(' ');
  const [deletedTicket, setDeletedTicket] = useState<SaveSummary>();
  // 存档备份：导入对话框（手机端先调起系统文件选择）、导出全部确认、手机分享。
  const [importing, setImporting] = useState<{ file?: File }>();
  const [exportAllOpen, setExportAllOpen] = useState(false);
  const [exportAllError, setExportAllError] = useState('');
  const [shareable, setShareable] = useState<{ file: File; text: string }>();
  const importInput = useRef<HTMLInputElement>(null);
  const backupExport = useBackupExport(repository);
  const backupVersion = useBackupStatusVersion();
  const invalidateList = useCallback(() => {
    listForDeletion.current?.controller.abort();
    listForDeletion.current = undefined;
    setListAuthorization(undefined);
    return ++listRequest.current;
  }, []);
  const querySaveList = useCallback(async (connection: SaveRepository, showAlert: boolean) => {
    // Route, manual refresh and cross-tab notifications share one request order.
    const request = invalidateList();
    try {
      const items = await connection.list();
      if (request !== listRequest.current) return;
      const authorization = { repository: connection, controller: new AbortController() };
      listForDeletion.current = authorization;
      setSaves(orderedSaves(items));
      setListAuthorization(authorization);
      setListError('');
      setError(current => [listFailure, loadFailure, staleListDelete].includes(current) ? '' : current);
    } catch (failure) {
      if (request !== listRequest.current) return;
      storageFailure(failure);
      setListError(listFailure);
      if (showAlert) setError(listFailure);
    } finally {
      if (request === listRequest.current) setLoading(false);
    }
  }, [invalidateList]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let connection: SaveRepository | undefined;
    const open = (onUpgradeFailure: (diagnostic: SaveDatabaseUpgradeDiagnostic) => void) => SaveRepository.open(undefined, undefined, () => {
      if (!signal.aborted) {
        invalidateList();
        setRepository(undefined);
        setError('其他页面正在升级本机存档库，本页已断开连接。请等生成结束后关闭旧标签页，重新打开新版游戏。');
      }
    }, onUpgradeFailure);
    let lastOpenFailure: SaveDatabaseOpenDiagnostic | undefined;
    void openSaveDatabase(open, signal, diagnostic => {
      lastOpenFailure = diagnostic;
      setDatabaseOpenDiagnostics(entries => [...entries.slice(-5), diagnostic]);
    }).then(repo => {
      connection = repo;
      if (signal.aborted) repo.close();
      else {
        setRepository(repo);
        if (repo.upgradedFrom) setError(previous =>
          [previous, '本机存档库已升级，已有数据保留。旧版无法再读取本机存档，请等生成结束后关闭旧标签页，使用新版继续。'].filter(Boolean).join(' '));
      }
    }).catch(failure => {
      if (signal.aborted) return;
      storageFailure(failure);
      setDatabaseOpenError(saveDatabaseOpenMessage(failure, lastOpenFailure?.upgrade));
      setLoading(false);
    });
    return () => {
      controller.abort();
      connection?.close();
    };
  }, [openRequest, invalidateList]);
  function retryDatabaseOpen() {
    invalidateList();
    setDatabaseOpenError(undefined);
    setLoading(true);
    setOpenRequest(request => request + 1);
  }
  const settingsDirty = localSettingsDirty || aiSettingsDirty || summarySettingsDirty || variablesDirty || worldbookDirty;
  const onRouteChange = useEffectEvent(() => {
    const nextRoute = window.location.hash;
    if (nextRoute === route) return;
    if (theaterLeave.current || (settingsOpen && settingsDirty)) {
      // Browser history and direct hash navigation bypass the application's navigation buttons.
      const previous = new URL(window.location.href);
      previous.hash = route;
      window.history.replaceState(window.history.state, '', previous);
      navigate(nextRoute.slice(1));
      return;
    }
    if (settingsOpen) requestSettingsClose();
    invalidateList();
    navigationRevision.current++;
    if (nextRoute !== `#game/${openingStart.current?.saveId}`) {
      openingStart.current?.revoke();
      openingStart.current = undefined;
    }
    setLoaded(undefined);
    setLoading(true);
    setHistorySaveId(undefined);
    setRoute(nextRoute);
  });
  useEffect(() => {
    const changed = () => onRouteChange();
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  useEffect(() => {
    if (!repository) return;
    let disposed = false;
    if (route.startsWith('#game/')) {
      const id = route.slice(6);
      repository
        .loadGame(id)
        .then(({ state, draft, instance }) => {
          if (!disposed) {
            let companionProfile: CompanionProfile | undefined;
            try {
              companionProfile = loadCompanionProfile(localStorage, state);
            } catch {
              setError('同伴创角档案无法读取，已隐藏无法确认来源的资料；正式存档未被修改。');
            }
            setLoaded({ state, draft, companionProfile, instance });
            setLoading(false);
          }
        })
        .catch(failure => {
          if (!disposed) {
            storageFailure(failure);
            setLoaded(undefined);
            setError(loadFailure);
            setLoading(false);
          }
        });
    } else void querySaveList(repository, true);
    return () => {
      disposed = true;
      invalidateList();
    };
  }, [repository, route, querySaveList, invalidateList]);
  useEffect(() => {
    if (!repository || gameRoute || route === '#create') return;
    const reload = () => void querySaveList(repository, false);
    const storage = (event: StorageEvent) => { if (event.key === theaterChangeKey || event.key === imageChange) reload(); };
    window.addEventListener('storage', storage);
    window.addEventListener('focus', reload);
    window.addEventListener(imageChange,reload);
    return () => {
      window.removeEventListener('storage', storage);
      window.removeEventListener('focus', reload);
      window.removeEventListener(imageChange,reload);
    };
  }, [repository, route, gameRoute, querySaveList]);
  function navigate(hash = '') {
    const leave = () => {
      if (settingsOpen) requestSettingsClose(() => changeRoute(hash));
      else changeRoute(hash);
    };
    if (theaterLeave.current) theaterLeave.current(leave);
    else leave();
  }
  function openSettings(fromMenu = false, target?: ConfigTarget) {
    const open = () => {
      settingsOpenedFromMenu.current = fromMenu;
      setSettingsTarget(target);
      setSettingsOpen(true);
    };
    if (theaterLeave.current) theaterLeave.current(open);
    else open();
  }
  function changeRoute(hash: string) {
    navigationRevision.current++;
    if (hash !== `game/${openingStart.current?.saveId}`) {
      openingStart.current?.revoke();
      openingStart.current = undefined;
    }
    setLoaded(undefined);
    setLoading(true);
    window.location.hash = hash;
    if (window.location.hash === route) setLoading(false);
  }
  function openSave(id: string, start?: OpeningStart) {
    const open = () => {
      openingStart.current?.revoke();
      openingStart.current = start;
      setSelected(id);
      setError('');
      try {
        writeDocument(localStorage, selectedKey, IdSchema, id);
      } catch {
        setError('已选择存档，但浏览器未能保存最近选择。');
      }
      changeRoute(`game/${id}`);
    };
    if (settingsOpen) requestSettingsClose(open);
    else open();
  }
  function changeForm(next: Creation) {
    if (lock.current) return;
    setForm(next);
    setHasDraft(true);
    try {
      writeDocument(localStorage, creationKey, CreationSchema, next);
    } catch {
      setError('填写内容暂未保存，刷新可能丢失。请检查浏览器存储空间或权限。');
    }
  }
  function resetCreationDraft() {
    if (lock.current) return false;
    const fresh = newCreation();
    try {
      clearCreationDraft(localStorage);
    } catch {
      setError('创角草稿未能清空，请检查浏览器存储权限后重试。');
      return false;
    }
    setForm(fresh);
    setHasDraft(false);
    setCreationWizardKey(fresh.saveId);
    setError('');
    return true;
  }
  function variablesSaved(result: VariableSnapshot) {
    openingStart.current?.revoke();
    setLoaded(current => current && current.instance === result.instance && current.state.createdAt === result.state.createdAt
      && canAcceptNpcView(current, result) ? { ...current, state: result.state, draft: result.draft } : current);
  }
  function saveSettings(next: Settings, base = settings) {
    const latest = readDocument(localStorage, settingsKey, SettingsSchema) ?? settings;
    const merged = mergeSettingsChanges(base, next, latest);
    writeDocument(localStorage, settingsKey, SettingsSchema, merged);
    setSettings(merged);
    return merged;
  }
  function savePlayerInstructions(value: string, original: string) {
    const base = { ...settings, prompts: { ...settings.prompts, playerInstructions: original } };
    saveSettings({ ...base, prompts: { ...base.prompts, playerInstructions: value } }, base);
  }
  async function create(difficulty?: StoryDifficulty) {
    if (!repository || lock.current) return;
    // 创角选择的剧情难度就是设置里的同一个全局选项：先写入设置，开局正文按它生成。
    if (difficulty && difficulty !== settings.prompts.difficulty) {
      try {
        saveSettings({ ...settings, prompts: { ...settings.prompts, difficulty } });
      } catch {
        setError('剧情难度保存失败，请检查浏览器存储权限后重试。');
        return;
      }
    }
    lock.current = true;
    const creationNavigation = navigationRevision.current;
    setBusy(true);
    setError('');
    try {
      const state = await createProfileSave(repository, form, settings);
      // 如果首次建档成功、写开局草稿失败，重试会沿用已建档的独立版本。
      const boundEdition = await repository.readOfficialEdition(state.saveId);
      try {
        clearCreationDraft(localStorage);
      } catch {
        /* 存档已成功，原草稿仍可安全重试。 */
      }
      setHasDraft(false);
      setForm(newCreation());
      // 创角保存期间离开过页面，不再持有自动开局授权；存档仍可从首页主动读取。
      if (window.location.hash === '#create' && navigationRevision.current === creationNavigation) {
        const matched = boundEdition === creationEdition(form);
        openSave(state.saveId, matched ? authorizeOpening(state) : undefined);
        if (!matched) {
          const version = boundEdition === 'v3' ? 'V3.0' : 'V2.0';
          setError(`当前存档已绑定 ${version}，与创角选择不同，未自动生成。请在设置中确认世界书版本后手动生成开局。`);
        }
      }
    } catch (e) {
      faults.failure('storage', e);
      setError(e instanceof Error ? e.message : '保存失败，请重试。');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function deleteSave() {
    if (!repository || !deleteConfirmation || lock.current) return;
    const { save: deleting, authorization } = deleteConfirmation;
    const { signal } = authorization.controller;
    // Only the query that supplied this confirmation may authorize it.
    if (authorization !== listForDeletion.current || authorization.repository !== repository || signal.aborted) return;
    lock.current = true;
    setBusy(true);
    setDeleteError('');
    try {
      if (deleting.status === 'readable') {
        await repository.delete(deleting.saveId, deleting.revision, deleting.instance ?? null, deleting.npcManagementRevision ?? 0, signal);
        forgetBackup(deleting.saveId);
      }
      else await repository.deleteUnreadable(deleting.storageKey, signal);
      try {
        if (typeof deleting.storageKey === 'string') localStorage.removeItem(companionProfileKey(deleting.storageKey));
      } catch {
        // 已删除的正式存档不再读取此 UI 档案。
      }
      if (!desktopUi) setDeletedTicket(deleting);
      setSaves(current => current.filter(item => item !== deleting));
      setDeleteConfirmation(undefined); setSaveNotice(saveDeleted);
      setError(current => [listFailure, loadFailure].includes(current) ? '' : current);
      if (selected === deleting.storageKey) {
        setSelected('');
        try {
          localStorage.removeItem(selectedKey);
        } catch {
          /* 无效选择在列表中不会继续使用。 */
        }
      }
      // Deletion has committed. A later refresh failure must not claim it rolled back.
      if (window.location.hash === route) await querySaveList(repository, true);
    } catch (error) {
      if (!signal.aborted) faults.failure('storage', error);
      if (signal.aborted) setDeleteError('删除期间开始重新读取存档列表，本次未删除数据。');
      else setDeleteError(error instanceof DataError && ['HISTORY_RECOVERY_REQUIRED', 'THEATER_RECOVERY_REQUIRED','IMAGE_RECOVERY_REQUIRED'].includes(error.code)
        ? error.message : '删除失败，存档可能已更新或存储不可用。请刷新列表后重试；本次未删除数据。');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function selectSave(id: string) {
    setSelected(id);
    try { writeDocument(localStorage, selectedKey, IdSchema, id); }
    catch { setError('未能保存最近选择'); }
  }
  function refreshSaves() {
    if (repository) void querySaveList(repository, true);
  }
  function requestDelete(save: SaveSummary) {
    if (!listAuthorization || listAuthorization !== listForDeletion.current || listAuthorization.repository !== repository
      || listAuthorization.controller.signal.aborted) {
      setError(staleListDelete);
      return;
    }
    setDeleteError(''); setSaveNotice(''); setDeleteConfirmation({ save, authorization: listAuthorization });
  }
  const readableSaves = saves.filter(save => save.status === 'readable');
  async function exportBackups(saveIds: string[]) {
    setSaveNotice(''); setShareable(undefined); setExportAllError('');
    try {
      const result = await backupExport.exportSaves(saveIds);
      setSaveNotice(result.text);
      if (!desktopUi && canShareFile(result.file)) setShareable(result);
      return true;
    } catch (failure) {
      const message = failure instanceof DataError && failure.code === 'BACKUP_TOO_LARGE' ? failure.message
        : '导出备份失败，未生成文件，存档没有改动。请刷新列表后重试。';
      if (exportAllOpen) setExportAllError(message);
      else setError(message);
      return false;
    }
  }
  function openImport() {
    setSaveNotice(''); setShareable(undefined);
    // 手机端直接调起系统文件选择，选中后用底部抽屉预览；电脑端先显示可拖放的选择窗口。
    if (desktopUi) setImporting({}); else importInput.current?.click();
  }
  function backupImported(imported: ImportedBackup[], exportedAt: string, complete: boolean) {
    if (!imported.length) return;
    const at = new Date(exportedAt);
    recordBackup(imported, Number.isNaN(at.getTime()) ? new Date() : at);
    setSaveNotice(imported.length === 1 ? `已导入「${imported[0].title}」，它已出现在存档馆里。` : `已导入 ${imported.length} 份存档，它们已出现在存档馆里。`);
    refreshSaves();
    if (complete) setImporting(undefined);
  }
  const backupOf = (save: SaveSummary) => save.status === 'readable' ? backupStatus(save) : undefined;
  const reminderCount = backupVersion >= 0 ? backupReminderCount(readableSaves) : 0;
  const backupReminder = reminderCount ? `有 ${reminderCount} 份存档从未备份。清除浏览器数据会丢失进度。` : undefined;
  const shareAction = shareable && shareable.text === saveNotice
    ? <button className="mh-share" onClick={() => void shareFile(shareable.file)}>分享到…</button> : undefined;
  const active = readableSaves.find((save) => save.saveId === selected) ?? readableSaves[0];
  const storageOpenNotice = databaseOpenError && <SaveDatabaseOpenNotice message={databaseOpenError}
    entries={databaseOpenDiagnostics} persistence={persistence} onRetry={retryDatabaseOpen}/>;
  const homeLoading = loading && !databaseOpenError;
  // 游戏中由原GameScreen提供唯一维护控制器；设置只是展示，不拥有任务生命周期。
  function requestSettingsClose(afterClose?:()=>void){
    settingsDestination.current=afterClose;
    if(settingsDirty)setConfirmSettingsClose(true);
    else{setSettingsOpen(false);settingsDestination.current=undefined;afterClose?.();}
  }
  const renderSettings = (memoryMaintenance?: ReactNode) => (
    <ArchivePanel title="设置" seal="设" eyebrow="SYSTEM · 系统" subtitle="本地偏好与 AI 渠道"
      settingsHost={{inGame:Boolean(gameRoute&&loaded)}} onClose={()=>requestSettingsClose()}
      returnFocus={()=>settingsOpenedFromMenu.current && mobileMenuToggle.current?.getClientRects().length
        ? mobileMenuToggle.current
        : document.querySelector<HTMLElement>('[data-settings-open]')}>
      <SettingsPanel initialTarget={settingsTarget} settings={settings} onSave={saveSettings} onOpenPlayerInstructions={() => setPlayerInstructionsOpen(true)} repository={repository}
        storageDiagnostics={(databaseOpenDiagnostics.length > 0 || persistence !== undefined) &&
          <SaveDatabaseOpenDiagnostics entries={databaseOpenDiagnostics} persistence={persistence}/>}
        variableInstance={loaded?.instance} companion={loaded?.companionProfile}
        variableSaveId={gameRoute ? loaded?.state.saveId : undefined}
        creationWorldbook={route === '#create' ? {
          edition: creationEdition(form), change: officialEdition => changeForm({ ...form, officialEdition }),
        } : undefined}
        currentPromptRevision={gameRoute && loaded ? JSON.stringify([loaded.instance, loaded.state.revision, loaded.draft?.draftRevision, loaded.state.npcManagementRevision]) : undefined}
        onVariablesDirtyChange={setVariablesDirty}
        onWorldbookDirtyChange={setWorldbookDirty}
        onVariablesSaved={variablesSaved}
        activeSaveId={loaded?.state.saveId ?? active?.saveId} memoryMaintenance={memoryMaintenance}
        haremPreference={gameRoute && loaded && repository ? {
          value: loaded.state.haremGenderPreference ?? 'female', pureLove: loaded.state.relationshipMode === 'pureLove',
          onChange: async (preference: HaremGenderPreference) => {
            const result = await repository.setHaremGenderPreference({
              saveId: loaded.state.saveId, expectedRevision: loaded.state.revision,
              expectedDraftRevision: loaded.draft?.draftRevision, expectedTurnId: loaded.draft?.turnId,
              preference, expectedInstance: loaded.instance ?? null,
            });
            setLoaded(current => current && canAcceptNpcView(current, result) ? { ...current, state: result.state, draft: result.draft, instance: result.instance } : current);
          },
        } : undefined}
        onLocalDirtyChange={setLocalSettingsDirty} onAiDirtyChange={setAiSettingsDirty} onSummaryDirtyChange={setSummarySettingsDirty} onOpenNotice={notices.open} />
    </ArchivePanel>
  );
  const assistantActions: NonNullable<ReadHost['actions']> = {
    onVariablesSaved: result => flushSync(() => variablesSaved(result)),
    saveSettings: (next, base) => flushSync(() => saveSettings(next, base)),
  };
  const faultNotice = <FaultNotice host={{
    scope: gameRoute && loaded ? { saveId: loaded.state.saveId, createdAt: loaded.state.createdAt, instance: loaded.instance } : null,
    actions: assistantActions, repository, get workflow() { return workflowView.current; }, settings: () => settings,
  }} />;
  return (
    <FaultContext value={faults}>
    <ActiveAssistant value={assistantProfile.profile.active ? assistantProfile.profile.custom : undefined}>
    <MusicProvider save={loaded && route === `#game/${loaded.state.saveId}` ? loaded.state : undefined}>
    <div ref={shell} data-immersive={gameRoute && immersive || undefined} className={gameRoute ? 'app-shell app-shell-game' : route === '#create' ? 'app-shell' : 'app-shell app-shell-home'}>
      {(gameRoute || route === '#create') && <header className="app-header">
        <a className="brand" href="#" aria-label="黑金王朝首页">
          <span className="brand-mark">黑</span>
          <span>
            黑金王朝<small>HEIJINWANGCHAO</small>
          </span>
        </a>
        <nav className="header-navigation" aria-label="主导航">
          <button onClick={() => navigate()}>游戏首页</button>
          <button onClick={() => openSettings()}>设置</button>
          {!gameRoute && <MusicToggle/>}
          {gameRoute && <button onClick={() => navigate()}>切换存档</button>}
          <span className="version">{PRODUCT_VERSION}</span>
        </nav>
        {gameRoute && <div className="mobile-game-top-actions"><MusicHeaderActions onSettings={() => openSettings()}/></div>}
        {gameRoute && <button ref={mobileMenuToggle} className="mobile-menu-toggle" aria-label="打开游戏菜单" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>☰</button>}
      </header>}
      {gameRoute && <div className="game-corner-brand" aria-label={`黑金王朝 ${PRODUCT_VERSION}`}>
        <span className="brand-mark" aria-hidden="true">黑</span>
        <span className="game-corner-name">黑金王朝<small>{PRODUCT_VERSION}</small></span>
      </div>}
      {gameRoute && menuOpen && <Dialog title="游戏菜单" seal="游" eyebrow="GAME MENU" closeLabel="关闭" small mobileVariant="actions" className="mobile-game-menu" onClose={() => setMenuOpen(false)}>
        <div className="mobile-menu-card">
        <nav className="game-menu" aria-label="游戏菜单">
          {!desktopUi && loaded && <MobileReadingMenu close={() => setMenuOpen(false)} enter={() => {
            setMenuOpen(false);
            setImmersive(true);
          }} />}
          {loaded && <AssistantEntry onOpen={openAssistant} />}
          <button onClick={() => { setMenuOpen(false); navigate(); }}>{!desktopUi&&<span className="mobile-seal" aria-hidden="true">首</span>}游戏首页</button>
          <button onClick={() => { setMenuOpen(false); navigate(); }}>{!desktopUi&&<span className="mobile-seal" aria-hidden="true">票</span>}切换存档</button>
          <button onClick={() => { setMenuOpen(false); openSettings(true); }}>{!desktopUi&&<span className="mobile-seal" aria-hidden="true">设</span>}设置</button>
          <span className="version">{!desktopUi&&'黑金王朝 · '}{PRODUCT_VERSION}</span>
        </nav>
        </div>
      </Dialog>}
      {error && !notices.kind && (
        <GlobalFeedback disabled={route === '#create'} className={route === '#create' ? 'app-error' : 'app-error feedback l-err'}>
          {route !== '#create' && <span className="feedback-icon global-feedback-icon" aria-hidden="true">误</span>}<span className="feedback-text">{error === listFailure && listErrorMessage ? listErrorMessage : error}</span>
          <button onClick={() => setError('')} aria-label="关闭提示">×</button>
        </GlobalFeedback>
      )}
      {route === '#create' && storageOpenNotice}
      {route === '#create' ? (
        <CreationWizard
          key={creationWizardKey}
          faultNotice={!assistantVisible && faultNotice}
          form={form}
          onChange={changeForm}
          onResetDraft={resetCreationDraft}
          timeoutSeconds={settings.runtime.timeoutSeconds}
          onCreate={(difficulty) => void create(difficulty)}
          difficulty={settings.prompts.difficulty}
          busy={busy || !repository}
          onExit={() => navigate()}
          topControls={<MusicHeaderActions onSettings={() => openSettings()}/>}
        />
      ) : route.startsWith('#game/') ? (
        loaded ? (
          <Suspense
            fallback={
              <main className="page">
                <Empty>正在打开游戏界面…</Empty>
              </main>
            }
          >
            <GameScreen
              key={`${loaded.state.saveId}:${loaded.undoGeneration ?? 0}`}
              appearance={appearance}
              immersive={immersive}
              onExitReading={leaveReading}
              openingStart={openingStart.current}
              assistantRuntime={workflowView}
              onOpenAssistant={openAssistant}
              onOpenConfig={target => { if (!settingsOpen) openSettings(false, target); }}
              onOpenSettings={() => settingsOpen?requestSettingsClose():openSettings()}
              theaterLeave={theaterLeave}
              onCloseSettings={requestSettingsClose}
              state={loaded.state}
              draft={loaded.draft}
              repository={repository!}
              onDraftSaved={(draft) =>
                setLoaded((current) =>
                  current?.state.saveId === draft.saveId && current.instance === loaded.instance && current.state.createdAt === loaded.state.createdAt
                  && current.state.revision === draft.baseSaveRevision && (!current.draft || current.draft.turnId !== draft.turnId || current.draft.baseSaveRevision !== draft.baseSaveRevision || current.draft.draftRevision <= draft.draftRevision)
                    ? { ...current, draft } : current,
                )
              }
              onCommitted={({ state, draft }) =>
                setLoaded((current) =>
                  current?.state.saveId === state.saveId && current.instance === loaded.instance && current.state.createdAt === loaded.state.createdAt
                  && current.state.revision <= state.revision
                    ? { ...current, state, draft }
                    : current,
                )
              }
              instance={loaded.instance}
              onNpcManaged={result => setLoaded(current => current && canAcceptNpcView(current, result) ? { ...current, state: result.state, draft: result.draft, instance: result.instance } : current)}
              onMemorySaved={(state) => setLoaded((current) =>
                current?.state.saveId === state.saveId && current.instance === loaded.instance && current.state.createdAt === loaded.state.createdAt
                  && current.state.revision === state.revision && (current.state.npcManagementRevision ?? 0) === (state.npcManagementRevision ?? 0)
                  ? { ...current, state } : current)}
              onUndone={({ state, draft }) => setLoaded(current =>
                current?.state.saveId === state.saveId && current.instance === loaded.instance && current.state.createdAt === loaded.state.createdAt
                  && current.state.revision < state.revision
                  ? { ...current, state, draft, undoGeneration: (current.undoGeneration ?? 0) + 1 } : current)}
              renderSettings={settingsOpen ? renderSettings : undefined}
              onOpenPlayerInstructions={() => setPlayerInstructionsOpen(true)}
              companionProfile={loaded.companionProfile}
              settings={settings}
              onSettings={(next, base) => {
                try {
                  saveSettings(next, base);
                } catch {
                  setError('运行偏好保存失败，请检查浏览器存储权限。');
                }
              }}
              onSaves={() => navigate()}
            />
          </Suspense>
        ) : (
          <main className="page">
            {storageOpenNotice || <Empty>{loading ? '正在读取存档…' : '未能打开存档，请返回首页重新选择。'}</Empty>}
            <button onClick={() => navigate()}>返回存档列表</button>
            {!loading && repository && !databaseOpenError && <SaveReadFailureActions repository={repository} saveId={route.slice(6)} onReport={() => setSaveReportOpen(true)} />}
          </main>
        )
      ) : (
        !desktopUi ? <MobileHomeScreen onOpenAssistant={openAssistant} saves={saves} active={active?.saveId} repository={repository}
          loading={homeLoading} busy={busy || backupExport.exporting} blocked={assistant === null || settingsOpen || Boolean(deleting) || Boolean(notices.kind) || Boolean(importing) || saveReportOpen}
          onHistory={setHistorySaveId} onImport={openImport} onExport={save => save.status === 'readable' && void exportBackups([save.saveId])} backupExporting={backupExport.exporting}
          backupOf={backupOf} noticeAction={shareAction} backupReminder={loading ? undefined : backupReminder}
          hasDraft={hasDraft} notice={saveNotice} listError={databaseOpenError ?? listWarning} deleteDisabled={!listReady || !repository} storageOpenNotice={storageOpenNotice} notices={<NoticeLinks onOpen={notices.open}/>}
          deletion={deletedTicket} onVoidShown={()=>setDeletedTicket(undefined)}
          onCreate={()=>{changeForm(form);navigate('create');}} onOpen={openSave} onSelect={selectSave}
          onDelete={requestDelete} onReport={() => setSaveReportOpen(true)} onSettings={()=>setSettingsOpen(true)} music={<MusicToggle/>} onRefresh={refreshSaves}/> :
        <HomeScreen onOpenAssistant={openAssistant} appearance={appearance} count={saves.length} loading={homeLoading} canCreate={!!repository} storageOpenNotice={storageOpenNotice}
          active={active ? `${active.title} · 保存于 ${dateTime(active.updatedAt)}` : undefined}
          hasDraft={hasDraft} notice={saveNotice} notices={<NoticeLinks onOpen={notices.open} />}
          onCreate={() => { changeForm(form); navigate('create'); }} onContinue={() => active && openSave(active.saveId)}
          onSettings={() => setSettingsOpen(true)} music={<MusicToggle/>} onRefresh={refreshSaves}
          onImport={openImport} onExportAll={() => { setSaveNotice(''); setExportAllError(''); setExportAllOpen(true); }}
          exportAllDisabled={!readableSaves.length || backupExport.exporting} backupReminder={loading ? undefined : backupReminder}>
          {homeLoading ? <Empty>正在读取本地存档…</Empty> : !databaseOpenError && <>
            {listWarning && <p className="empty err">{listWarning}</p>}
            {!saves.length && !listError && <Empty>还没有开始的人生。<br />创建角色，留下第一份存档。</Empty>}
            {saves.map((save, i) => (
              <SaveCard key={`${typeof save.storageKey}:${saveKeyText(save.storageKey)}`} save={save} index={i}
                selected={save.status === 'readable' && active?.saveId === save.saveId} repository={repository}
                backup={backupOf(save)} exporting={backupExport.exporting}
                onExport={save.status === 'readable' ? () => void exportBackups([save.saveId]) : undefined}
                onHistory={save.status === 'readable' ? () => setHistorySaveId(save.saveId) : undefined}
                onOpen={openSave} onSelect={selectSave} onDelete={() => requestDelete(save)} deleteDisabled={!listReady || !repository}
                onReport={() => setSaveReportOpen(true)} />
            ))}
          </>}
        </HomeScreen>
      )}
      {!assistantVisible && route !== '#create' && faultNotice}
      {panel && assistantVisible && <AssistantHost faultNotice={faultNotice} launch={panel.launch} controller={assistantProfile}
        key={JSON.stringify(assistant)} scope={panel.scope} repository={repository}
        actions={assistantActions}
        workflow={workflowView} settings={settings} onClose={() => setAssistant(undefined)} />}
      {saveReportOpen && <Dialog paperPalette tone="paper" title="上报读档问题" small mobileVariant="sheet" onClose={() => setSaveReportOpen(false)}>
        {persistence !== undefined && <SaveDatabaseOpenDiagnostics persistence={persistence}/>}
        <SuggestionFeedback initialCategory="problem" />
      </Dialog>}
      {!gameRoute && route !== '#create' && <input ref={importInput} type="file" accept=".json,application/json" hidden aria-label="选择备份文件"
        onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) setImporting({ file }); }} />}
      {historySaveId && repository && <Suspense fallback={<Dialog title="历史存档" onClose={() => setHistorySaveId(undefined)}><p>正在打开历史存档…</p></Dialog>}>
        <HistorySaves repository={repository} saveId={historySaveId} settings={settings}
          summary={readableSaves.find(save => save.saveId === historySaveId)} onClose={() => setHistorySaveId(undefined)}
          onRestored={result => {
            setHistorySaveId(undefined); openSave(result.state.saveId, authorizeHistoryStart(result.state, result.draft));
          }}/>
      </Suspense>}
      {importing && repository && <BackupImportDialog repository={repository} file={importing.file}
        onClose={() => setImporting(undefined)} onImported={backupImported} />}
      {exportAllOpen && <Dialog paperPalette tone="paper" title="导出全部存档" small feedback="info" seal="备"
        closeDisabled={backupExport.exporting} onClose={() => { if (!backupExport.exporting) setExportAllOpen(false); }}>
        <p>把 {readableSaves.length} 份可读取的存档打包成一个备份文件。{saves.length > readableSaves.length && '无法读取的存档不会打包，请用它卡片上的「导出原始数据」。'}</p>
        <ul className="dialog-consequences">
          <li>包含：游戏进度、未结算的草稿、小剧场</li>
          <li>不包含：AI 密钥、渠道与设置、撤回记录、手动历史收藏（请单独导出节点）</li>
        </ul>
        {readableSaves.length > maxBackupEntries && <Feedback role="alert" level="err">单个备份最多容纳 {maxBackupEntries} 份存档，请分别导出。</Feedback>}
        {exportAllError && <Feedback role="alert" level="err">{exportAllError}</Feedback>}
        <div className="dialog-actions feedback-dialog-actions">
          <button disabled={backupExport.exporting} onClick={() => setExportAllOpen(false)}>取消</button>
          <button className="primary" disabled={backupExport.exporting || !readableSaves.length || readableSaves.length > maxBackupEntries}
            onClick={() => void exportBackups(readableSaves.map(save => save.saveId)).then(done => { if (done) setExportAllOpen(false); })}>
            {backupExport.exporting ? '正在导出…' : `导出 ${readableSaves.length} 份存档`}</button>
        </div>
      </Dialog>}
      {notices.kind && <NoticeDialog announcement={notices.announcement} key={desktopUi?notices.kind:'mobile-notice'} automatic={notices.automatic} kind={notices.kind} muted={notices.muted}
        onMutedChange={notices.setMuted} onClose={notices.close} />}
      {settingsOpen && !(gameRoute && loaded) && renderSettings()}
      {playerInstructionsOpen && <PlayerInstructionsEditor value={settings.prompts.playerInstructions}
        onSave={savePlayerInstructions} onClose={() => setPlayerInstructionsOpen(false)} />}
      <PresetEditorLauncher state={loaded && route === `#game/${loaded.state.saveId}` ? loaded.state : undefined} />
      {settingsOpen && confirmSettingsClose && <UnsavedAiChanges subject={variablesDirty ? '存档变量' : worldbookDirty ? '世界书' : summarySettingsDirty ? '记忆设置' : localSettingsDirty ? '本地偏好' : undefined} onContinue={() => {setConfirmSettingsClose(false);settingsDestination.current=undefined;}} onDiscard={() => {
        setConfirmSettingsClose(false);
        setLocalSettingsDirty(false); setAiSettingsDirty(false); setSummarySettingsDirty(false); setVariablesDirty(false); setWorldbookDirty(false);
        setSettingsOpen(false);const destination=settingsDestination.current;settingsDestination.current=undefined;destination?.();
      }} />}
      {deleting && (
        <Dialog
          paperPalette tone="paper"
          title="删除这份存档？"
          small feedback="err" seal="删" mobileVariant="confirm" footer={<button disabled={busy} onClick={()=>setDeleteConfirmation(undefined)}>取消</button>}
          onClose={() => {
            if (!busy) setDeleteConfirmation(undefined);
          }}
        >
          <p>{deleting.status === 'readable'
            ? `将永久删除「${deleting.title}」及其小剧场、关联草稿、回合提交回执、全部自动历史和手动收藏。此操作无法撤销，请先导出重要历史节点。`
            : `仅在没有关联手动收藏或小剧场时，才允许永久删除「${deleting.title}」及其草稿、回合提交回执和自动历史。此操作无法撤销。`}</p>
          <p className="save-record-key">存档记录 ID：{saveKeyText(deleting.storageKey)}</p>
          {deleting.status === 'unreadable' && <p>此存档无法读取，建议取消并先导出主存档原始数据。{rawSaveHistoryNotice}</p>}
          {confirmationNotice && <Feedback role="alert" level="err" mobileAs="p">{confirmationNotice}</Feedback>}
          <div className="dialog-actions">
            {desktopUi&&<button disabled={busy} onClick={() => setDeleteConfirmation(undefined)}>
              取消
            </button>}
            <button className="danger" disabled={busy || !confirmationReady} onClick={() => void deleteSave()}>
              {busy ? '正在删除…' : '确认删除'}
            </button>
          </div>
        </Dialog>
      )}
    </div>
    </MusicProvider>
    </ActiveAssistant>
    </FaultContext>
  );
}

import updated from './manifest-125.json';

/** Adjust host-specific calls only in the loaded copy. */
export function adaptHuluPreset(raw: string, id?: string): string {
  const modern = id === updated.id;
  const data = JSON.parse(raw) as { extensions?: { tavern_helper?: { scripts?: Array<{ content?: string }> } } };
  const scripts = data.extensions?.tavern_helper?.scripts ?? [];
  if (scripts.length !== 1 || typeof scripts[0].content !== 'string') throw new Error('呼噜呼噜脚本资源缺失');
  let content = scripts[0].content;
  function replaceOnce(before: string, after: string) {
    if (content.split(before).length !== 2) throw new Error('呼噜呼噜脚本版本不匹配');
    content = content.replace(before, after);
  }
  // The host accepts the model reply before persisting the story. Trial words are committed
  // only after a separate, matching story_saved notification from the draft repository.
  replaceOnce(
    'const onGenEnded = function (arg) { settleSelfHealTurn(getCtx(), "GENERATION_ENDED", arg).catch(() => {}); };',
    'const onGenEnded = function (arg, accepted, failure) { if (accepted === true) { selfHealState.turnState.awaitingSave = true; selfHealState.turnState.active = false; selfHealState.turnState.handled = true; } else settleSelfHealTurn(getCtx(), "GENERATION_ENDED", failure || arg).catch(() => {}); };\n    const onStorySaved = function (saved) { const ts = selfHealState.turnState; if (!ts.awaitingSave || !isRetryTurnCurrent(ts) || saved?.saveId !== ts.retryLease.saveId || saved?.turnId !== ts.retryLease.turnId) return; if (selfHealState.attemptCount > 0 && selfHealState.trialTerms.length > 0) commitTrialTermsToLexicon(selfHealState.trialTerms, "learned"); selfHealState.consecutiveCircuitBreaks = 0; selfHealState.trialTerms = []; selfHealState.attemptCount = 0; ts.awaitingSave = false; };',
  );
  replaceOnce('    unbindPrev(tavern_events.GENERATION_ENDED, prevHandlers.onGenEnded);',
    '    unbindPrev(tavern_events.GENERATION_ENDED, prevHandlers.onGenEnded);\n    unbindPrev(tavern_events.STORY_SAVED, prevHandlers.onStorySaved);');
  replaceOnce('    if (tavern_events.GENERATION_ENDED) eventOn(tavern_events.GENERATION_ENDED, onGenEnded);',
    '    if (tavern_events.GENERATION_ENDED) eventOn(tavern_events.GENERATION_ENDED, onGenEnded);\n    if (tavern_events.STORY_SAVED) eventOn(tavern_events.STORY_SAVED, onStorySaved);');
  replaceOnce('hwEv.__huluhuluEventHandlers = { onPromptReady, onMessageReceived, onGenStopped, onGenEnded };',
    'hwEv.__huluhuluEventHandlers = { onPromptReady, onMessageReceived, onGenStopped, onGenEnded, onStorySaved };');
  // The original handler treats a long assistant message in chat as success. In this host
  // that message can be the previous draft during regeneration, so success comes only from STORY_SAVED.
  replaceOnce('      } else if (plain.length >= 280) {', '      } else if (false /* confirmed by STORY_SAVED */) {');
  // The scanner can outlive its generation. Keep its retry on the original save and turn.
  replaceOnce('  function scheduleSelfHealTrigger() {\n    setTimeout(() => {\n      if (selfHealState.turnState.userStopped || selfHealState.turnState.infraError) {\n        selfHealState.internalRetryPending = false;\n        return;\n      }\n      runSlash("/trigger").catch(() => {});\n    }, 180);\n  }',
    `  function isRetryTurnCurrent(ts) {
    return ts === selfHealState.turnState && ts.retryLease && globalThis.huluhuluRetryLeaseCurrent?.(ts.retryLease) === true;
  }
  function scheduleSelfHealTrigger(ts) {
    setTimeout(() => {
      if (ts !== selfHealState.turnState) return;
      if (!isRetryTurnCurrent(ts) || ts.userStopped || ts.infraError) {
        selfHealState.internalRetryPending = false;
        selfHealState.pendingRetryLease = null;
        return;
      }
      globalThis.huluhuluRetry(ts.retryLease).catch(() => {});
    }, 180);
  }`);
  replaceOnce('if (!cfg.autoSelfHealEnabled || ts.userStopped || ts.infraError || selfHealState.cooldownRemainingTurns > 0)',
    'if (!cfg.autoSelfHealEnabled || !isRetryTurnCurrent(ts) || ts.userStopped || ts.infraError || selfHealState.cooldownRemainingTurns > 0)');
  replaceOnce('      if (selfHealState.turnState.userStopped || selfHealState.turnState.infraError) {\n        selfHealState.internalRetryPending = false;',
    '      if (ts !== selfHealState.turnState) return;\n      if (!isRetryTurnCurrent(ts) || ts.userStopped || ts.infraError) {\n        selfHealState.internalRetryPending = false;\n        selfHealState.pendingRetryLease = null;');
  replaceOnce('      selfHealState.internalRetryPending = true;\n      scheduleSelfHealTrigger();',
    '      selfHealState.internalRetryPending = true;\n      selfHealState.pendingRetryLease = ts.retryLease;\n      scheduleSelfHealTrigger(ts);');
  // SillyTavern's local backend path does not exist here. The bridge uses the selected
  // game channel and credential vault for the preset's optional secondary request.
  replaceOnce('const resp = await fetchFn(target.url, init);',
    'const resp = target.via === "same_source_backend" && typeof globalThis.huluhuluFetch === "function" ? await globalThis.huluhuluFetch(target, messages, opts, ctrl?.signal) : await fetchFn(target.url, init);');
  // Preview should show the same slot ordering, yield and deduplication without starting
  // a self-heal turn or consuming a pending rescue. The original source stays untouched.
  const baseline = modern ? '    injectDynamicBaselinePrompts(eventData);\n' : '';
  replaceOnce('if (!eventData || eventData.dryRun || !Array.isArray(eventData.chat)) return;\n' + baseline + '    ensureFormatterHook();',
    'if (!eventData || !Array.isArray(eventData.chat)) return;\n' + baseline + '    if (!eventData.dryRun) ensureFormatterHook();');
  replaceOnce('    const ctxForTurn = getCtx();\n    if (selfHealState.internalRetryPending) {',
    '    if (!eventData.dryRun) {\n    const ctxForTurn = getCtx();\n    if (selfHealState.internalRetryPending && globalThis.huluhuluRetryLeaseCurrent?.(selfHealState.pendingRetryLease)) {\n      selfHealState.pendingRetryLease = null;');
  replaceOnce('    } else {\n      selfHealState.attemptCount = 0;\n      selfHealState.trialTerms = [];',
    '    } else {\n      selfHealState.internalRetryPending = false;\n      selfHealState.pendingRetryLease = null;\n      selfHealState.attemptCount = 0;\n      selfHealState.trialTerms = [];');
  replaceOnce('      createdAt: Date.now(),\n    };\n\n    function extractStitchInner',
    '      createdAt: Date.now(),\n      retryLease: globalThis.huluhuluCaptureRetryLease?.(),\n    };\n    }\n\n    function extractStitchInner');
  replaceOnce('    showThinkingActive = eventData.chat.some((m) =>',
    '    if (eventData.dryRun) { stripRoutingTags(eventData.chat); return; }\n    showThinkingActive = eventData.chat.some((m) =>');
  // In SillyTavern MESSAGE_RECEIVED mutates the saved chat message. This host saves a
  // parsed Story instead, so expose the same text projection before Story parsing.
  replaceOnce('  function onMessageReceived(mesId) {',
    `  globalThis.huluhuluPostprocess = function (text) {
    let out = shieldActive && Object.keys(activeReverseMap).length ? restoreText(text, activeReverseMap) : text;
    if (isRescueTurn) out = out.replace(RX_META_ACK_HEAD, "");
    out = out.replace(/<rescue_once\\s*\\/?>|<\\/?(?:rule|builtin|slot)_[a-z0-9_]+>/gi, "");
    out = out.replace(/(?:(?<!\\ufffd)\\ufffd*\\u2800+|(?<=[\\u4e00-\\u9fff])[\\u2000-\\u200a\\u2420\\u2423]+(?=[\\u4e00-\\u9fff]))/g, "");
    isRescueTurn = false;
    return out;
  };
  function onMessageReceived(mesId) {`);
  if (modern) {
    for (const key of ['hulu-self-heal-settings:v1', 'hulu-self-heal-lexicon:v1'])
      replaceOnce(JSON.stringify(key), JSON.stringify(key + ':' + id));
    replaceOnce('const ta = hostDoc ? hostDoc.getElementById("send_textarea") : null;',
      'const ta = hostDoc?.getElementById("player-input") || hostDoc?.getElementById("send_textarea");');
  } else replaceOnce('const ta = typeof document !== "undefined" ? document.getElementById("send_textarea") : null;',
    'const ta = getHostWin()?.document?.getElementById("player-input") || (typeof document !== "undefined" ? document.getElementById("send_textarea") : null);');
  replaceOnce('        await runSlash("/trigger");\n      }\n    } catch (_) {\n      oneShotRescuePending = false;',
    '        await runSlash("/preset-retry-force");\n      }\n    } catch (_) {\n      oneShotRescuePending = false;');
  // A native <dialog> is in the browser top layer. Place the preset's own
  // settings overlay inside it so its buttons remain clickable.
  replaceOnce('hostDoc.body?.appendChild?.(overlay);',
    '(hostDoc.querySelector("dialog.hulu-panel[open]") || hostDoc.body)?.appendChild?.(overlay);');
  scripts[0].content = content;
  return JSON.stringify(data);
}

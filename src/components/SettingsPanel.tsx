/**
 * Settings: general/accessibility, data & storage, performance, privacy,
 * shortcuts, language and about. Everything is local-first and every toggle
 * says plainly what it does.
 */
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { IconClose, IconTrash, IconDownload, IconFolder } from './Icons';
import {
  auditStorage, cleanOrphans, clearWaveformCache, clearAllHistories,
  createBackup, listBackups, deleteBackup, restoreBackup, findMissingMedia, relinkFiles,
  type Backup, type CacheReport, type MissingMedia,
} from '../lib/dataSafety';
import { saveSafetyPrefs } from '../lib/deviceProfile';
import { applyPrefs, buildBugReport, crashReportFields, loadPrefs, neverSent, savePrefs, REPO_URL, SPONSORS_URL, type Prefs } from '../lib/prefs';
import { useCallback, useRef } from 'react';
import { useDialog } from './ui';
import { BINDINGS, bindingGroups, bindingRows, keymapConflicts, loadKeymap, normalizeCombo, resetKeymap, saveKeymap, type Keymap } from '../lib/keymap';
import { LOCALES, getLocale, setLocale, t, translationCoverage, formatDate, formatBytesLocalized } from '../lib/i18n';
import { errorMessage, formatBytes } from '../lib/utils';
import { getMediaURL } from '../engine/media';
import {
  installedPlugins, fetchRegistry, installFromRegistry, uninstallPlugin, enablePlugin, disablePlugin,
  permissionSummary, DEFAULT_REGISTRY_URL, type InstalledPlugin, type Registry,
} from '../lib/pluginLoader';
import { APP_VERSION } from '../lib/appUpdate';

type TabId = 'general' | 'data' | 'performance' | 'privacy' | 'shortcuts' | 'plugins' | 'language' | 'about';

const TABS: { id: TabId; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'data', label: 'Data & storage' },
  { id: 'performance', label: 'Performance' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'shortcuts', label: 'Shortcuts' },
  { id: 'plugins', label: 'Plugins' },
  { id: 'language', label: 'Language' },
  { id: 'about', label: 'About' },
];

export function SettingsPanel() {
  const open = useStore((s) => s.ui.showSettings);
  const setUI = useStore((s) => s.setUI);
  const theme = useStore((s) => s.ui.theme);
  const toggleTheme = useStore((s) => s.toggleTheme);
  const safety = useStore((s) => s.safety);
  const [tab, setTab] = useState<TabId>((loadPrefs().settingsTab as TabId) || 'general');
  // Settings is a hand-rolled dialog, so it needs the shared behaviour that
  // Modal gets for free: Escape closes, Tab stays inside, focus returns to the
  // gear/ctrl+, opener. Without this, Escape did nothing (reproduced).
  const panelRef = useRef<HTMLDivElement>(null);
  // Keep the close handler stable: useDialog captures the opener on mount, and a
  // new handler identity on every render re-ran the effect, losing the opener
  // so Escape dropped focus on <body> instead of returning it to the gear.
  const closeSettings = useCallback(() => setUI({ showSettings: false }), [setUI]);
  useDialog(panelRef, closeSettings, open);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs());
  const [report, setReport] = useState<CacheReport | null>(null);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [missing, setMissing] = useState<MissingMedia[]>([]);
  const [keymap, setKeymap] = useState<Keymap>(loadKeymap());
  const [listening, setListening] = useState<string | null>(null);
  const [locale, setLocaleState] = useState(getLocale());
  const [busy, setBusy] = useState('');
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([]);
  const [registry, setRegistry] = useState<Registry | null>(null);
  const [registryErr, setRegistryErr] = useState('');
  const [consent, setConsent] = useState<Registry['plugins'][number] | null>(null);

  const projectId = useStore((s) => s.project.id);

  useEffect(() => { applyPrefs(prefs); }, [prefs]);

  useEffect(() => {
    if (!open) return;
    void auditStorage().then(setReport).catch(() => undefined);
    void listBackups(projectId).then(setBackups).catch(() => undefined);
    const s = useStore.getState();
    void findMissingMedia(s.project, s.assets).then(setMissing).catch(() => undefined);
    setPlugins(installedPlugins());
  }, [open, projectId]);

  useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') { setListening(null); return; }
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      const parts: string[] = [];
      if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');
      parts.push(e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key);
      const combo = normalizeCombo(parts.join('+'));
      const next = { ...keymap, [listening]: combo };
      setKeymap(next);
      saveKeymap(next);
      setListening(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listening, keymap]);

  if (!open) return null;

  const update = (patch: Partial<Prefs>) => setPrefs(savePrefs(patch));
  const refresh = () => {
    void auditStorage().then(setReport).catch(() => undefined);
    void listBackups(projectId).then(setBackups).catch(() => undefined);
  };
  const conflicts = keymapConflicts(keymap);

  const doClean = async () => {
    setBusy('Cleaning…');
    try {
      const r = await cleanOrphans();
      useStore.getState().toast(`Removed ${r.removedMedia} orphaned media file${r.removedMedia === 1 ? '' : 's'} and ${r.removedPeaks} waveform${r.removedPeaks === 1 ? '' : 's'} (${formatBytes(r.freedBytes)})`, 'success');
      refresh();
    } catch (e) { useStore.getState().toast(errorMessage(e), 'error'); }
    setBusy('');
  };

  const doBackup = async () => {
    const s = useStore.getState();
    await createBackup(s.project, s.assets, prefs.backupLimit);
    useStore.getState().toast('Backup saved on this device', 'success');
    refresh();
  };

  const doRestore = async (b: Backup) => {
    const found = await restoreBackup(projectId, b.id);
    if (!found) return;
    useStore.getState().askConfirm({
      title: 'Restore this backup?',
      body: `"${found.name}" from ${formatDate(found.createdAt)} will replace the current timeline. A backup of the current state is made first.`,
      confirmLabel: 'Restore',
      onConfirm: () => {
        void (async () => {
          const s = useStore.getState();
          await createBackup(s.project, s.assets, prefs.backupLimit);
          s.loadProjectData(found.project, found.assets);
          for (const a of found.assets) if (a.kind !== 'lut') void getMediaURL(a.id);
          setUI({ showSettings: false });
          s.toast('Backup restored', 'success');
        })();
      },
    });
  };

  return (
    <div className="modal-overlay" role="presentation" onPointerDown={(e) => { if (e.target === e.currentTarget) setUI({ showSettings: false }); }}>
      <div className="modal settings-modal" role="dialog" aria-modal="true" aria-label={t('settings.title')} ref={panelRef} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{t('settings.title')}</h2>
          <button className="icon-btn" aria-label={t('common.close')} onClick={() => setUI({ showSettings: false })}><IconClose /></button>
        </div>
        <div className="settings-body">
          <nav className="settings-tabs" role="tablist" aria-label="Settings sections">
            {TABS.map((x) => (
              <button key={x.id} role="tab" aria-selected={tab === x.id} className={`settings-tab ${tab === x.id ? 'active' : ''}`}
                onClick={() => { setTab(x.id); update({ settingsTab: x.id }); }}>
                {x.label}
              </button>
            ))}
          </nav>

          <div className="settings-content" role="tabpanel">
            {tab === 'general' && (
              <>
                <div className="field">
                  <label htmlFor="set-theme">{t('settings.theme')}</label>
                  <div className="seg" id="set-theme">
                    <button className={theme === 'dark' ? 'active' : ''} onClick={() => { if (theme !== 'dark') toggleTheme(); }}>{t('settings.theme.dark')}</button>
                    <button className={theme === 'light' ? 'active' : ''} onClick={() => { if (theme !== 'light') toggleTheme(); }}>{t('settings.theme.light')}</button>
                  </div>
                </div>
                <label className="check-row">
                  <input type="checkbox" checked={prefs.highContrast} onChange={(e) => update({ highContrast: e.target.checked })} />
                  <span>{t('settings.highContrast')}<span className="small faint"> Stronger borders and text contrast.</span></span>
                </label>
                <label className="check-row">
                  <input type="checkbox" checked={prefs.reduceMotion} onChange={(e) => update({ reduceMotion: e.target.checked })} />
                  <span>{t('settings.reduceMotion')}<span className="small faint"> Disables interface animations.</span></span>
                </label>
                <div className="field">
                  <label htmlFor="set-scale">{t('settings.uiScale')} · {Math.round(prefs.uiScale * 100)}%</label>
                  <input id="set-scale" type="range" min={0.85} max={1.4} step={0.05} value={prefs.uiScale}
                    onChange={(e) => update({ uiScale: Number(e.target.value) })} />
                </div>
                <div className="field">
                  <label htmlFor="set-autosave">{t('settings.autosave')} delay · {prefs.autosaveSeconds.toFixed(1)}s</label>
                  <input id="set-autosave" type="range" min={0.3} max={5} step={0.1} value={prefs.autosaveSeconds}
                    onChange={(e) => update({ autosaveSeconds: Number(e.target.value) })} />
                  <span className="small faint">Edits are written to this device after you stop for this long.</span>
                </div>
                <label className="check-row">
                  <input type="checkbox" checked={prefs.showTips} onChange={(e) => update({ showTips: e.target.checked })} />
                  <span>In-app tips</span>
                </label>
              </>
            )}

            {tab === 'data' && (
              <>
                <p className="small">Everything is stored in this browser's IndexedDB. Export a .lemonit file to move a project to another device.</p>
                {report && (
                  <div className="stat-grid">
                    <div><b>{formatBytesLocalized(report.usage)}</b><span>{t('settings.storage')}</span></div>
                    <div><b>{report.projects}</b><span>Projects</span></div>
                    <div><b>{report.mediaFiles}</b><span>Media files</span></div>
                    <div><b>{formatBytesLocalized(report.mediaBytes)}</b><span>Media bytes</span></div>
                    <div><b>{report.peakFiles}</b><span>Waveform caches</span></div>
                    <div><b>{report.backups}</b><span>Backups</span></div>
                  </div>
                )}
                {report && report.quota > 0 && (
                  <div className="storage-bar" aria-label="Storage used"><div style={{ width: `${Math.min(100, (report.usage / report.quota) * 100)}%` }} /></div>
                )}
                {missing.length > 0 && (
                  <div className="warn-box" role="status">
                    <b>{missing.length} media file{missing.length === 1 ? '' : 's'} missing on this device</b>
                    <p className="small">{missing.map((m) => `${m.asset.name} (${m.clips} clip${m.clips === 1 ? '' : 's'})`).join(', ')}</p>
                    <label className="btn sm">
                      Relink files…
                      <input type="file" multiple hidden onChange={(e) => {
                        const files = Array.from(e.target.files ?? []);
                        e.target.value = '';
                        void (async () => {
                          const s = useStore.getState();
                          const r = await relinkFiles(s.assets, files, s.updateAsset);
                          for (const x of r.relinked) void getMediaURL(x.assetId);
                          s.toast(`Relinked ${r.relinked.length} file${r.relinked.length === 1 ? '' : 's'}${r.unmatched.length ? ` · ${r.unmatched.length} unmatched` : ''}`, 'success');
                          setMissing(await findMissingMedia(useStore.getState().project, useStore.getState().assets));
                        })();
                      }} />
                    </label>
                  </div>
                )}
                <div className="row gap" style={{ flexWrap: 'wrap', marginTop: 8 }}>
                  <button className="btn sm" disabled={!!busy} onClick={doClean}><IconTrash style={{ width: 14, height: 14 }} /> {t('settings.cleanOrphans')}</button>
                  <button className="btn sm" onClick={() => { void clearWaveformCache().then((n) => { useStore.getState().toast(`Cleared ${n} waveform caches`, 'success'); refresh(); }); }}>{t('settings.clearWaveforms')}</button>
                  <button className="btn sm" onClick={() => { void clearAllHistories().then((n) => { useStore.getState().toast(`Cleared ${n} saved undo stacks`, 'success'); refresh(); }); }}>Clear undo history</button>
                </div>
                {report && (report.orphanMedia.length > 0 || report.orphanPeaks.length > 0) && (
                  <p className="small faint">{report.orphanMedia.length} orphaned media file{report.orphanMedia.length === 1 ? '' : 's'} ({formatBytes(report.orphanMedia.reduce((n, o) => n + o.bytes, 0))}) and {report.orphanPeaks.length} orphaned waveforms can be removed. Files belonging to a saved project are never touched.</p>
                )}

                <div className="panel-label" style={{ marginTop: 12 }}>{t('settings.backups')}</div>
                <div className="field">
                  <label htmlFor="set-backups">Keep the last {prefs.backupLimit} automatic snapshots</label>
                  <input id="set-backups" type="range" min={1} max={20} step={1} value={prefs.backupLimit} onChange={(e) => update({ backupLimit: Number(e.target.value) })} />
                </div>
                <button className="btn sm" onClick={() => void doBackup()}><IconFolder style={{ width: 14, height: 14 }} /> Back up now</button>
                {backups.map((b) => (
                  <div key={b.id} className="model-row">
                    <div className="m-info">
                      <b>{b.name}</b>
                      <span className="small faint">{formatDate(b.createdAt)} · {formatBytes(b.bytes)} · {b.project.tracks.reduce((n, tr) => n + tr.clips.length, 0)} clips</span>
                    </div>
                    <button className="btn sm" onClick={() => void doRestore(b)}>{t('common.restore')}</button>
                    <button className="icon-btn" aria-label={`Delete backup from ${formatDate(b.createdAt)}`}
                      onClick={() => { void deleteBackup(projectId, b.id).then(refresh); }}><IconTrash /></button>
                  </div>
                ))}
                {backups.length === 0 && <p className="small faint">No snapshots yet. One is taken automatically every 10 minutes of editing.</p>}
              </>
            )}

            {tab === 'performance' && (
              <>
                <p className="small">Detected: {safety.device.cores} cores · {safety.device.memoryGB} GB reported memory · {safety.device.mobile ? 'mobile' : 'desktop'}.</p>
                <div className="field">
                  <label htmlFor="set-lowend">{t('settings.lowEnd')}</label>
                  <select id="set-lowend" className="input" value={safety.prefs.lowEndMode}
                    onChange={(e) => useStore.getState().setSafety({ prefs: saveSafetyPrefs({ lowEndMode: e.target.value as 'auto' | 'on' | 'off' }) })}>
                    <option value="auto">{t('common.auto')} — {safety.device.lowEnd ? 'on for this device' : 'off for this device'}</option>
                    <option value="on">{t('common.on')}</option>
                    <option value="off">{t('common.off')}</option>
                  </select>
                </div>
                <label className="check-row">
                  <input type="checkbox" checked={safety.prefs.batterySaver}
                    onChange={(e) => useStore.getState().setSafety({ prefs: saveSafetyPrefs({ batterySaver: e.target.checked }) })} />
                  <span>{t('settings.batterySaver')}<span className="small faint"> Below {Math.round(safety.prefs.batteryThreshold * 100)}% and unplugged, preview quality drops.</span></span>
                </label>
                <label className="check-row">
                  <input type="checkbox" checked={safety.prefs.thermalGuard}
                    onChange={(e) => useStore.getState().setSafety({ prefs: saveSafetyPrefs({ thermalGuard: e.target.checked }) })} />
                  <span>{t('settings.thermalGuard')}<span className="small faint"> A web page cannot read a temperature sensor. Instead we watch frame times: sustained missed frames reduce quality until playback recovers.</span></span>
                </label>
                <div className="stat-grid">
                  <div><b>{safety.decision.tier}</b><span>Current tier</span></div>
                  <div><b>{Math.round(safety.decision.scale * 100)}%</b><span>Preview scale</span></div>
                  <div><b>{safety.power.supported ? `${Math.round(safety.power.level * 100)}%` : 'n/a'}</b><span>Battery</span></div>
                  <div><b>{safety.perf.frameMs ? `${Math.round(safety.perf.frameMs)} ms` : '—'}</b><span>Frame time</span></div>
                </div>
                {safety.decision.reasons.length > 0 && (
                  <ul className="small faint">{safety.decision.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
                )}
                <p className="small faint">Export quality is never reduced by these settings — only the live preview.</p>
              </>
            )}

            {tab === 'privacy' && (
              <>
                <p className="small"><b>{t('privacy.localFirst')}</b> There is no account, no analytics and no watermark.</p>
                <label className="check-row">
                  <input type="checkbox" checked={prefs.crashReports} onChange={(e) => update({ crashReports: e.target.checked })} />
                  <span>{t('settings.telemetry')}<span className="small faint"> {prefs.crashReports ? 'Prepares a GitHub issue you can read before sending.' : t('settings.telemetryOff')}</span></span>
                </label>
                {prefs.crashReports && (
                  <div className="warn-box">
                    <b>Exactly what a report contains</b>
                    <ul className="small">{crashReportFields().map((f) => <li key={f}>{f}</li>)}</ul>
                    <b>Never included</b>
                    <ul className="small">{neverSent().map((f) => <li key={f}>{f}</li>)}</ul>
                    <button className="btn sm" onClick={() => {
                      const s = useStore.getState();
                      const draft = buildBugReport({
                        version: APP_VERSION, userAgent: navigator.userAgent,
                        screen: `${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio}`,
                        locale: getLocale(),
                        project: {
                          tracks: s.project.tracks.length,
                          clips: s.project.tracks.reduce((n, tr) => n + tr.clips.length, 0),
                          width: s.project.settings.width, height: s.project.settings.height, fps: s.project.settings.fps,
                        },
                        storage: report ? { usage: report.usage, quota: report.quota } : undefined,
                      });
                      window.open(draft.url, '_blank', 'noopener');
                    }}>Preview the report on GitHub</button>
                  </div>
                )}
                <label className="check-row">
                  <input type="checkbox" checked={prefs.updateCheck} onChange={(e) => update({ updateCheck: e.target.checked })} />
                  <span>{t('settings.updateCheck')}<span className="small faint"> Off by default. When on, the app asks GitHub once a day whether a newer release exists. No other request is made.</span></span>
                </label>
                <p className="small faint">AI models are downloaded once from Hugging Face when you first use a feature, then cached and run offline. Nothing you edit is uploaded.</p>
              </>
            )}

            {tab === 'shortcuts' && (
              <>
                <p className="small">Click a shortcut, then press the keys you want. Changes apply immediately and stay on this device.</p>
                {conflicts.length > 0 && (
                  <div className="warn-box" role="status">
                    <b>Conflicting bindings</b>
                    {conflicts.map((c) => <p key={c.combo} className="small">{c.combo}: {c.actions.join(', ')}</p>)}
                  </div>
                )}
                {/* Render the groups the registry actually declares, so a new
                    action can never be silently missing from this list. */}
                {bindingGroups().map((group) => (
                  <div key={group}>
                    <div className="panel-label" style={{ marginTop: 10 }}>{group}</div>
                    {bindingRows(keymap).filter((b) => b.group === group).map((b) => (
                      <div key={b.action} className="keyrow">
                        <span className="small">{b.label}</span>
                        <button className={`keycap ${listening === b.action ? 'listening' : ''} ${b.custom ? 'custom' : ''}`}
                          aria-label={`Rebind ${b.label}, currently ${b.combo}`}
                          onClick={() => setListening(listening === b.action ? null : b.action)}>
                          {listening === b.action ? 'Press keys…' : b.combo}
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
                <button className="btn sm ghost" style={{ marginTop: 10 }} onClick={() => { resetKeymap(); setKeymap({}); }}>{t('common.reset')} all shortcuts</button>
                <p className="small faint">{BINDINGS.length} rebindable actions. Keys not listed here keep their built-in behaviour.</p>
              </>
            )}

            {tab === 'plugins' && (
              <>
                <p className="small">
                  Plugins are free, open-source add-ons that register new commands. They run on this
                  device with only the permissions they declare. Install ones you trust —
                  <a href="docs/plugins.html" target="_blank" rel="noopener noreferrer"> how plugins work</a>.
                </p>
                <div className="panel-label" style={{ marginTop: 8 }}>Installed</div>
                {plugins.length === 0 && <p className="small faint">No plugins installed yet.</p>}
                {plugins.map((p) => (
                  <div key={p.manifest.id} className="model-row">
                    <div className="m-info">
                      <b>{p.manifest.name} <span className="small faint">v{p.manifest.version}</span></b>
                      <span className="small faint">{p.manifest.description}</span>
                      <span className="small faint">{p.manifest.license} · {permissionSummary(p.manifest).join(' · ') || 'no permissions'}</span>
                    </div>
                    <label className="check-row" style={{ margin: 0 }}>
                      <input type="checkbox" checked={p.enabled} onChange={(e) => {
                        if (e.target.checked) void enablePlugin(p.manifest.id).then(() => setPlugins(installedPlugins()));
                        else { disablePlugin(p.manifest.id); setPlugins(installedPlugins()); }
                      }} />
                      <span className="small">{p.enabled ? 'On' : 'Off'}</span>
                    </label>
                    <button className="icon-btn" aria-label={`Uninstall ${p.manifest.name}`}
                      onClick={() => { uninstallPlugin(p.manifest.id); setPlugins(installedPlugins()); }}><IconTrash /></button>
                  </div>
                ))}

                <div className="panel-label" style={{ marginTop: 12 }}>Community registry</div>
                <div className="row gap" style={{ flexWrap: 'wrap' }}>
                  <button className="btn sm" onClick={() => {
                    setRegistryErr('');
                    void fetchRegistry().then(setRegistry).catch((e) => setRegistryErr(e instanceof Error ? e.message : String(e)));
                  }}>Browse community plugins</button>
                  <span className="small faint">{DEFAULT_REGISTRY_URL.replace('https://', '')}</span>
                </div>
                {registryErr && <p className="small" role="alert">{registryErr}</p>}
                {registry && registry.plugins.map((entry) => {
                  const installed = plugins.some((x) => x.manifest.id === entry.id);
                  return (
                    <div key={entry.id} className="model-row">
                      <div className="m-info">
                        <b>{entry.name} <span className="small faint">v{entry.version}</span></b>
                        <span className="small faint">{entry.description}</span>
                        <span className="small faint">{entry.license} · {entry.author}</span>
                      </div>
                      {installed
                        ? <span className="small faint">Installed</span>
                        : <button className="btn sm" onClick={() => setConsent(entry)}>Install…</button>}
                    </div>
                  );
                })}

                {consent && (
                  <div className="warn-box" role="dialog" aria-label={`Install ${consent.name}`}>
                    <b>Install {consent.name} v{consent.version}?</b>
                    <p className="small">{consent.description} — by {consent.author}, {consent.license}.</p>
                    <p className="small"><b>It will be able to:</b></p>
                    <ul className="small">{permissionSummary(consent).map((x) => <li key={x}>{x}</li>)}</ul>
                    <p className="small faint">Source: {consent.entry}</p>
                    <div className="row gap">
                      <button className="btn sm primary" onClick={() => {
                        const entry = consent;
                        setConsent(null);
                        void installFromRegistry(entry)
                          .then(() => { setPlugins(installedPlugins()); useStore.getState().toast(`${entry.name} installed`, 'success'); })
                          .catch((e) => useStore.getState().toast(e instanceof Error ? e.message : String(e), 'error'));
                      }}>Install</button>
                      <button className="btn sm ghost" onClick={() => setConsent(null)}>Cancel</button>
                    </div>
                  </div>
                )}
              </>
            )}

            {tab === 'language' && (
              <>
                <p className="small">Translations are community-contributed JSON files in the repository. Adding a language is a pull request, not a service.</p>
                <div className="field">
                  <label htmlFor="set-locale">{t('settings.language')}</label>
                  <select id="set-locale" className="input" value={locale} onChange={(e) => {
                    const code = e.target.value;
                    void setLocale(code).then(() => setLocaleState(code));
                  }}>
                    {LOCALES.map((l) => <option key={l.code} value={l.code}>{l.name} — {l.englishName}{l.rtl ? ' (RTL)' : ''}</option>)}
                  </select>
                </div>
                <p className="small faint">
                  {translationCoverage(locale).percent}% of the interface catalogue is translated
                  ({translationCoverage(locale).translated}/{translationCoverage(locale).total} strings).
                  Untranslated strings fall back to English. Right-to-left layout is applied automatically for Arabic and Hebrew.
                </p>
                <p className="small faint">Dates and numbers follow the selected locale: {formatDate(Date.now())} · {formatBytesLocalized(1536000)}.</p>
              </>
            )}

            {tab === 'about' && (
              <>
                <h3>Lemonit {APP_VERSION}</h3>
                <p className="small">Free and open source under GPL-3.0-or-later. No paywalls, no watermark, no accounts, no tracking.</p>
                <div className="row gap" style={{ flexWrap: 'wrap' }}>
                  <button className="btn sm" onClick={() => useStore.getState().setUI({ showSettings: false, showWhatsNew: true })}>What’s new</button>
                  <a className="btn sm" href={`${REPO_URL}/blob/main/CHANGELOG.md`} target="_blank" rel="noopener noreferrer">{t('settings.changelog')}</a>
                  <a className="btn sm" href={`${REPO_URL}/blob/main/THIRD_PARTY_LICENSES.md`} target="_blank" rel="noopener noreferrer">{t('settings.licenses')}</a>
                  <a className="btn sm" href={`${REPO_URL}/issues/new/choose`} target="_blank" rel="noopener noreferrer">{t('settings.bugReport')}</a>
                  <a className="btn sm" href={SPONSORS_URL} target="_blank" rel="noopener noreferrer">{t('settings.support')}</a>
                </div>
                <p className="small faint" style={{ marginTop: 10 }}>
                  Supporting the project is entirely optional and never changes what the app can do.
                </p>
                <div className="panel-label" style={{ marginTop: 12 }}>Bundled assets</div>
                <p className="small faint">
                  Sound effects are synthesised by Lemonit and released CC0. The Inter font is OFL-1.1.
                  Generated LUTs are CC0. AI model licenses are listed in the AI tab and in THIRD_PARTY_LICENSES.md.
                </p>
                <button className="btn sm ghost" style={{ marginTop: 10 }} onClick={() => {
                  void import('../lib/utils').then(({ downloadBlob }) => {
                    downloadBlob(new Blob([JSON.stringify({ prefs, safety: safety.prefs, keymap, locale }, null, 2)], { type: 'application/json' }), 'lemonit-preferences.json');
                  });
                }}><IconDownload style={{ width: 14, height: 14 }} /> Export my preferences</button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

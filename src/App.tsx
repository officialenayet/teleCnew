import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AuthStep,
  CloudEntry,
  FOLDER_COLORS,
  MeInfo,
  TeleCloudWebClient,
  UploadItem,
  formatBytes,
  friendlyAuthError,
  mimeFromName,
} from './lib/telegram';

const tg = new TeleCloudWebClient();

const COUNTRIES = [
  { name: 'Bangladesh', dial: '+880' },
  { name: 'India', dial: '+91' },
  { name: 'United States', dial: '+1' },
  { name: 'United Kingdom', dial: '+44' },
  { name: 'UAE', dial: '+971' },
  { name: 'Saudi Arabia', dial: '+966' },
  { name: 'Malaysia', dial: '+60' },
  { name: 'Singapore', dial: '+65' },
];

function hexColor(argb: number): string {
  return `#${(argb & 0xffffff).toString(16).padStart(6, '0')}`;
}

function FolderSvg({ color, size = 24 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path
        d="M3 6.5C3 5.12 4.12 4 5.5 4H9.4C10.05 4 10.67 4.26 11.12 4.72L12.4 6H18.5C19.88 6 21 7.12 21 8.5V17.5C21 18.88 19.88 20 18.5 20H5.5C4.12 20 3 18.88 3 17.5V6.5Z"
        fill={color}
      />
    </svg>
  );
}

function fileIcon(mime: string) {
  if (mime.startsWith('image/')) return '🖼';
  if (mime.startsWith('video/')) return '🎬';
  if (mime.startsWith('audio/')) return '🎵';
  if (mime === 'application/pdf') return '📕';
  return '📄';
}

function canPreview(e: CloudEntry) {
  return (
    e.mime.startsWith('image/') ||
    e.mime.startsWith('video/') ||
    e.mime.startsWith('audio/') ||
    e.mime === 'application/pdf' ||
    e.name.toLowerCase().endsWith('.pdf')
  );
}

export default function App() {
  const [auth, setAuth] = useState<AuthStep>('LOADING');
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [me, setMe] = useState<MeInfo | null>(null);

  // Login state
  const envConfigured = Boolean(import.meta.env.VITE_TG_API_ID && import.meta.env.VITE_TG_API_HASH);
  const savedApi = useMemo(() => tg.getSavedApi(), []);
  const [apiId, setApiId] = useState(savedApi.apiId ? String(savedApi.apiId) : '');
  const [apiHash, setApiHash] = useState(savedApi.apiHash || '');
  const [showApiBox, setShowApiBox] = useState(!envConfigured && (!savedApi.apiId || !savedApi.apiHash));
  const [dial, setDial] = useState('+880');
  const [phoneInput, setPhoneInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [pwInput, setPwInput] = useState('');
  const [resendSec, setResendSec] = useState(45);
  const [busyAuth, setBusyAuth] = useState(false);

  // Cloud data state
  const [tab, setTab] = useState<number>(0); // 0: Home, 1: Backup, 2: Cloud, 3: Search, 4: Settings
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<CloudEntry[]>([]);
  const [extraFolders, setExtraFolders] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('telecloud_folders') || '[]');
    } catch {
      return [];
    }
  });
  const [folderColors, setFolderColors] = useState<Record<string, number>>(() => {
    try {
      return JSON.parse(localStorage.getItem('telecloud_colors') || '{}');
    } catch {
      return {};
    }
  });
  const [starred, setStarred] = useState<number[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('telecloud_starred') || '[]');
    } catch {
      return [];
    }
  });

  // Upload Queue
  const [queue, setQueue] = useState<UploadItem[]>([]);
  const [hideUploadBar, setHideUploadBar] = useState(false);
  const [showUploadsSheet, setShowUploadsSheet] = useState(false);
  const [sheetFilter, setSheetFilter] = useState(0);
  const processingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const uploadTargetRef = useRef('');

  // Cloud UI modals & multi-select
  const [sortMode, setSortMode] = useState(0);
  const [fileLimit, setFileLimit] = useState(120);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedFolders, setSelectedFolders] = useState<string[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<number[]>([]);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [batchConfirm, setBatchConfirm] = useState(false);

  const [fabOpen, setFabOpen] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderNameInput, setFolderNameInput] = useState('');
  const [folderColorInput, setFolderColorInput] = useState(FOLDER_COLORS[0]);
  const [folderMenuPath, setFolderMenuPath] = useState<string | null>(null);
  const [editingFolderPath, setEditingFolderPath] = useState<string | null>(null);

  const [pickedFile, setPickedFile] = useState<CloudEntry | null>(null);
  const [previewEntry, setPreviewEntry] = useState<CloudEntry | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewProgress, setPreviewProgress] = useState(0);

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFilter, setSearchFilter] = useState('All');

  useEffect(() => {
    localStorage.setItem('telecloud_folders', JSON.stringify(extraFolders));
  }, [extraFolders]);

  useEffect(() => {
    localStorage.setItem('telecloud_colors', JSON.stringify(folderColors));
  }, [folderColors]);

  useEffect(() => {
    localStorage.setItem('telecloud_starred', JSON.stringify(starred));
  }, [starred]);

  useEffect(() => {
    (async () => {
      try {
        const step = await tg.initExistingSession();
        setAuth(step);
        if (step === 'READY') {
          await syncAfterReady();
        }
      } catch (e: any) {
        setError(e?.message || 'Failed to initialize session');
        setAuth('PHONE');
      }
    })();
  }, []);

  useEffect(() => {
    if (auth !== 'CODE' || resendSec <= 0) return;
    const t = setInterval(() => setResendSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [auth, resendSec]);

  useEffect(() => {
    setFileLimit(120);
    setSelectionMode(false);
    setSelectedFolders([]);
    setSelectedFiles([]);
  }, [path]);

  async function syncAfterReady() {
    setStatusMsg('Syncing files from Telegram…');
    try {
      const info = await tg.getMe();
      setMe(info);
      const { entries: recEntries, folders: recFolders } = await tg.restoreAll();
      setEntries(recEntries);
      setExtraFolders((prev) => Array.from(new Set([...prev, ...recFolders])));
      tg.subscribeRealtime(() => {
        tg.restoreAll().then(({ entries: e2, folders: f2 }) => {
          setEntries(e2);
          setExtraFolders((prev) => Array.from(new Set([...prev, ...f2])));
        });
      });
    } catch (e: any) {
      setError(e?.message || 'Sync failed');
    } finally {
      setStatusMsg(null);
    }
  }

  async function handleSendPhone() {
    setError(null);
    setBusyAuth(true);
    try {
      const fullPhone = phoneInput.startsWith('+') ? phoneInput.trim() : `${dial}${phoneInput.replace(/^0+/, '').trim()}`;
      const res = await tg.sendPhone(fullPhone, Number(apiId), apiHash);
      setResendSec(res.timeout || 45);
      setAuth(res.step);
    } catch (e: any) {
      setError(friendlyAuthError(e));
    } finally {
      setBusyAuth(false);
    }
  }

  async function handleVerifyCode() {
    setError(null);
    setBusyAuth(true);
    try {
      const next = await tg.verifyCode(otpInput);
      setAuth(next);
      if (next === 'READY') await syncAfterReady();
    } catch (e: any) {
      setError(friendlyAuthError(e));
    } finally {
      setBusyAuth(false);
    }
  }

  async function handleResendCode() {
    if (resendSec > 0) return;
    setError(null);
    setBusyAuth(true);
    try {
      const t = await tg.resendCode();
      setResendSec(t || 45);
    } catch (e: any) {
      setError(friendlyAuthError(e));
    } finally {
      setBusyAuth(false);
    }
  }

  async function handleVerifyPassword() {
    setError(null);
    setBusyAuth(true);
    try {
      const next = await tg.verifyPassword(pwInput);
      setAuth(next);
      if (next === 'READY') await syncAfterReady();
    } catch (e: any) {
      setError(friendlyAuthError(e));
    } finally {
      setBusyAuth(false);
    }
  }

  // Upload queue processor
  useEffect(() => {
    if (processingRef.current) return;
    const next = queue.find((q) => q.status === 'WAITING');
    if (!next) return;

    processingRef.current = true;
    (async () => {
      setQueue((prev) => prev.map((q) => (q.id === next.id ? { ...q, status: 'UPLOADING', error: undefined } : q)));
      try {
        const entry = await tg.uploadFile(next, (uploadedBytes) => {
          setQueue((prev) => prev.map((q) => (q.id === next.id ? { ...q, uploadedBytes } : q)));
        });
        setEntries((prev) => [entry, ...prev.filter((e) => e.msgId !== entry.msgId)]);
        if (entry.topic) {
          setExtraFolders((prev) => (prev.includes(entry.topic) ? prev : [...prev, entry.topic]));
        }
        setQueue((prev) =>
          prev.map((q) => (q.id === next.id ? { ...q, status: 'DONE', uploadedBytes: q.totalBytes } : q)),
        );
      } catch (e: any) {
        const isPaused = e?.message === 'PAUSED';
        setQueue((prev) =>
          prev.map((q) =>
            q.id === next.id
              ? { ...q, status: isPaused ? 'PAUSED' : 'FAILED', error: isPaused ? undefined : e?.message || 'Upload failed' }
              : q,
          ),
        );
      } finally {
        processingRef.current = false;
      }
    })();
  }, [queue]);

  function enqueueFiles(fileList: FileList | null, targetTopic: string, isFolderUpload = false) {
    if (!fileList || fileList.length === 0) return;
    const items: UploadItem[] = [];
    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      let topic = targetTopic;
      if (isFolderUpload && (f as any).webkitRelativePath) {
        const rel = String((f as any).webkitRelativePath);
        const relDir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
        topic = [targetTopic, relDir].filter(Boolean).join('/');
      }
      items.push({
        id: `${Date.now()}_${i}_${Math.random().toString(36).slice(2)}`,
        name: f.name,
        topic,
        file: f,
        totalBytes: f.size,
        uploadedBytes: 0,
        status: 'WAITING',
      });
    }
    setHideUploadBar(false);
    setQueue((prev) => [...prev, ...items]);
  }

  function triggerPickFiles(targetTopic: string) {
    uploadTargetRef.current = targetTopic;
    fileInputRef.current?.click();
  }

  function triggerPickFolder(targetTopic: string) {
    uploadTargetRef.current = targetTopic;
    folderInputRef.current?.click();
  }

  async function openPreview(e: CloudEntry) {
    setPreviewEntry(e);
    setPreviewUrl(null);
    setPreviewProgress(0);
    try {
      const url = await tg.fetchPreviewUrl(e, setPreviewProgress);
      setPreviewUrl(url);
    } catch (err: any) {
      setError(err?.message || 'Preview failed');
      setPreviewEntry(null);
    }
  }

  function closePreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewEntry(null);
    setPreviewUrl(null);
  }

  // Computed folder & file lists for current path
  const prefix = path ? `${path}/` : '';
  const folderCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of entries) {
      if (e.topic.startsWith(prefix) && e.topic !== path) {
        const k = e.topic.slice(prefix.length).split('/')[0];
        map.set(k, (map.get(k) || 0) + 1);
      }
    }
    for (const f of extraFolders) {
      if (f.startsWith(prefix) && f !== path) {
        const k = f.slice(prefix.length).split('/')[0];
        if (!map.has(k)) map.set(k, 0);
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [entries, extraFolders, path, prefix]);

  const currentFiles = useMemo(() => {
    const base = entries.filter((e) => e.topic === path);
    if (sortMode === 1) return [...base].sort((a, b) => a.name.localeCompare(b.name));
    if (sortMode === 2) return [...base].sort((a, b) => b.size - a.size);
    return [...base].sort((a, b) => b.date - a.date);
  }, [entries, path, sortMode]);

  const topFolders = useMemo(() => {
    const set = new Set<string>();
    entries.forEach((e) => {
      if (e.topic) set.add(e.topic.split('/')[0]);
    });
    extraFolders.forEach((f) => {
      if (f) set.add(f.split('/')[0]);
    });
    return Array.from(set).sort();
  }, [entries, extraFolders]);

  // Auth Screens
  if (auth !== 'READY') {
    return (
      <div className="app-shell" style={{ justifyContent: 'center', padding: 24 }}>
        <div className="glass-card" style={{ padding: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 14,
                background: 'var(--ink-black)',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 20,
              }}
            >
              ✈
            </div>
            <div>
              <div style={{ fontSize: 22, fontWeight: 800 }}>TeleCloud Web</div>
              <div style={{ fontSize: 12.5, color: 'var(--soft-text)' }}>100% Serverless · Synced with your App</div>
            </div>
          </div>

          {auth === 'LOADING' && <p style={{ color: 'var(--soft-text)' }}>Connecting to Telegram…</p>}

          {auth === 'PHONE' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {showApiBox ? (
                <div style={{ background: 'var(--subtle-bg)', padding: 12, borderRadius: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 700 }}>Telegram API Credentials (my.telegram.org)</div>
                  <input className="input-box" placeholder="API ID (e.g. 1234567)" value={apiId} onChange={(e) => setApiId(e.target.value)} />
                  <input className="input-box" placeholder="API Hash" value={apiHash} onChange={(e) => setApiHash(e.target.value)} />
                </div>
              ) : !envConfigured ? (
                <button className="pill-btn" style={{ alignSelf: 'flex-start' }} onClick={() => setShowApiBox(true)}>
                  ⚙ API Settings
                </button>
              ) : null}

              <div style={{ display: 'flex', gap: 8 }}>
                <select className="input-box" style={{ width: 130 }} value={dial} onChange={(e) => setDial(e.target.value)}>
                  {COUNTRIES.map((c) => (
                    <option key={c.dial} value={c.dial}>
                      {c.name} ({c.dial})
                    </option>
                  ))}
                </select>
                <input
                  className="input-box"
                  placeholder="Phone number"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                />
              </div>

              <button className="primary-btn" disabled={busyAuth} onClick={handleSendPhone}>
                {busyAuth ? 'Sending code…' : 'Continue'}
              </button>
            </div>
          )}

          {auth === 'CODE' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 13, color: 'var(--soft-text)' }}>Enter the code sent to your Telegram app.</div>
              <input className="input-box" placeholder="5-digit code" value={otpInput} onChange={(e) => setOtpInput(e.target.value)} />
              <button className="primary-btn" disabled={busyAuth} onClick={handleVerifyCode}>
                {busyAuth ? 'Verifying…' : 'Sign in'}
              </button>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <button className="pill-btn" disabled={resendSec > 0 || busyAuth} onClick={handleResendCode}>
                  {resendSec > 0 ? `Resend in ${resendSec}s` : 'Resend code'}
                </button>
                <button className="pill-btn" onClick={() => setAuth('PHONE')}>
                  Change number
                </button>
              </div>
            </div>
          )}

          {auth === 'PASSWORD' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 13, color: 'var(--soft-text)' }}>Two-step verification is enabled. Enter your Telegram password.</div>
              <input
                type="password"
                className="input-box"
                placeholder="2FA Password"
                value={pwInput}
                onChange={(e) => setPwInput(e.target.value)}
              />
              <button className="primary-btn" disabled={busyAuth} onClick={handleVerifyPassword}>
                {busyAuth ? 'Unlocking…' : 'Unlock'}
              </button>
            </div>
          )}

          {error && <div style={{ color: 'var(--error-red)', fontSize: 12.5, marginTop: 12, fontWeight: 600 }}>{error}</div>}
        </div>
      </div>
    );
  }

  const allFolderPaths = folderCounts.map(([n]) => prefix + n);
  const allFileIds = currentFiles.map((f) => f.msgId);
  const totalSelected = selectedFolders.length + selectedFiles.length;
  const allSelected =
    allFolderPaths.length + allFileIds.length > 0 &&
    allFolderPaths.every((fp) => selectedFolders.includes(fp)) &&
    allFileIds.every((id) => selectedFiles.includes(id));

  return (
    <div className="app-shell">
      {/* Hidden inputs for files & PC folder */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          enqueueFiles(e.target.files, uploadTargetRef.current, false);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as any)}
        style={{ display: 'none' }}
        onChange={(e) => {
          enqueueFiles(e.target.files, uploadTargetRef.current, true);
          e.target.value = '';
        }}
      />

      <div style={{ flex: 1, padding: '16px 20px 110px' }}>
        {tab === 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 12.5, color: 'var(--soft-text)', fontWeight: 500 }}>Good day</div>
                <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-0.5px' }}>{me?.name || 'TeleCloud'}</div>
              </div>
              <div
                onClick={() => setTab(4)}
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: '50%',
                  background: 'var(--ink-black)',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {me?.name?.[0]?.toUpperCase() || 'T'}
              </div>
            </div>

            <div className="glass-card" style={{ borderRadius: 999, padding: '12px 16px', cursor: 'pointer', color: 'var(--hint-text)' }} onClick={() => setTab(3)}>
              🔍 Search files, folders, media
            </div>

            <div style={{ background: 'var(--dark-hero)', color: '#fff', borderRadius: 26, padding: 20 }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>✈ Telegram Cloud</div>
              <div style={{ fontSize: 38, fontWeight: 800, marginTop: 10 }}>
                {entries.length} <span style={{ fontSize: 15, fontWeight: 500, opacity: 0.72 }}>files</span>
              </div>
              <div style={{ fontSize: 12.5, opacity: 0.6 }}>in {topFolders.length} folders · real-time synced</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginTop: 16 }}>
                {[
                  { label: 'Upload', icon: '⬆', fn: () => triggerPickFiles('') },
                  { label: 'PC Folder', icon: '🗂', fn: () => triggerPickFolder('') },
                  {
                    label: 'New Folder',
                    icon: '📁',
                    fn: () => {
                      setFolderNameInput('');
                      setFolderColorInput(FOLDER_COLORS[0]);
                      setCreatingFolder(true);
                    },
                  },
                  { label: 'Sync', icon: '↻', fn: () => syncAfterReady() },
                ].map((b) => (
                  <button
                    key={b.label}
                    onClick={b.fn}
                    style={{
                      background: 'var(--dark-hero-btn)',
                      color: '#fff',
                      border: 'none',
                      borderRadius: 16,
                      padding: '10px 6px',
                      cursor: 'pointer',
                      fontSize: 11.5,
                      fontWeight: 600,
                    }}
                  >
                    <div style={{ fontSize: 16, marginBottom: 4 }}>{b.icon}</div>
                    {b.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>Folders ({topFolders.length})</div>
              <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 4 }}>
                {topFolders.map((name) => {
                  const cnt = entries.filter((e) => e.topic === name || e.topic.startsWith(`${name}/`)).length;
                  const c = hexColor(folderColors[name] ?? FOLDER_COLORS[0]);
                  return (
                    <div
                      key={name}
                      className="glass-card"
                      style={{ minWidth: 145, cursor: 'pointer', padding: 14 }}
                      onClick={() => {
                        setPath(name);
                        setTab(2);
                      }}
                    >
                      <FolderSvg color={c} size={26} />
                      <div style={{ fontWeight: 600, fontSize: 13.5, marginTop: 8 }}>{name}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--soft-text)' }}>{cnt} files</div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="glass-card" style={{ cursor: 'pointer' }} onClick={() => setTab(2)}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                <span>🟢 Images: <b>{entries.filter((e) => e.mime.startsWith('image/')).length}</b></span>
                <span>🔵 Videos: <b>{entries.filter((e) => e.mime.startsWith('video/')).length}</b></span>
                <span>⭐ Starred: <b>{starred.length}</b></span>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--soft-text)', marginTop: 10 }}>
                Total backed up: {formatBytes(entries.reduce((s, e) => s + e.size, 0))}
              </div>
            </div>
          </div>
        )}

        {tab === 1 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontSize: 26, fontWeight: 800 }}>PC & Auto Backup</div>
            <div className="glass-card">
              <div style={{ fontWeight: 700, fontSize: 16 }}>Upload Entire PC Folder</div>
              <div style={{ fontSize: 13, color: 'var(--soft-text)', margin: '6px 0 14px' }}>
                Select any folder from your computer—all nested subfolders and files will upload directly to your Telegram Cloud and appear on your phone immediately.
              </div>
              <button className="primary-btn" onClick={() => triggerPickFolder(path)}>
                🗂 Choose PC Folder to Upload
              </button>
            </div>
          </div>
        )}

        {tab === 2 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Top Bar */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              {selectionMode ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      className="pill-btn"
                      onClick={() => {
                        setSelectionMode(false);
                        setSelectedFolders([]);
                        setSelectedFiles([]);
                      }}
                    >
                      ✕
                    </button>
                    <b>{totalSelected} selected</b>
                  </div>
                  <button
                    className={`pill-btn ${allSelected ? 'active' : ''}`}
                    onClick={() => {
                      if (allSelected) {
                        setSelectedFolders([]);
                        setSelectedFiles([]);
                      } else {
                        setSelectedFolders(allFolderPaths);
                        setSelectedFiles(allFileIds);
                      }
                    }}
                  >
                    {allSelected ? 'Deselect all' : 'Select all'}
                  </button>
                </>
              ) : (
                <>
                  <div>
                    {path && (
                      <button className="pill-btn" onClick={() => setPath(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')}>
                        ← Back
                      </button>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {allFolderPaths.length + allFileIds.length > 0 && (
                      <button className="pill-btn" onClick={() => setSelectionMode(true)}>
                        ☑ Select
                      </button>
                    )}
                    <button className="pill-btn" onClick={() => setSortMode((s) => (s + 1) % 3)}>
                      ⇅ {sortMode === 1 ? 'A–Z' : sortMode === 2 ? 'Size' : 'Newest'}
                    </button>
                  </div>
                </>
              )}
            </div>

            <div style={{ fontSize: 28, fontWeight: 800 }}>{path ? path.split('/').pop() : 'Cloud'}</div>

            {/* Breadcrumbs */}
            {path && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <button className="pill-btn" onClick={() => setPath('')}>
                  Telegram Cloud
                </button>
                {path.split('/').map((part, idx, arr) => {
                  const target = arr.slice(0, idx + 1).join('/');
                  const isLast = idx === arr.length - 1;
                  return (
                    <React.Fragment key={target}>
                      <span style={{ color: 'var(--soft-text)', fontWeight: 700 }}>→</span>
                      <button className={`pill-btn ${isLast ? 'active' : ''}`} onClick={() => !isLast && setPath(target)}>
                        {part}
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>
            )}

            {/* Quick actions */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              <button className="primary-btn" onClick={() => triggerPickFiles(path)}>
                ☁ Upload
              </button>
              <button className="primary-btn secondary" onClick={() => triggerPickFolder(path)}>
                🗂 PC Folder
              </button>
              <button
                className="primary-btn secondary"
                onClick={() => {
                  setFolderNameInput('');
                  setFolderColorInput(FOLDER_COLORS[0]);
                  setCreatingFolder(true);
                }}
              >
                📁 New
              </button>
            </div>

            {/* Folders */}
            {folderCounts.length > 0 && (
              <div style={{ marginTop: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                  <b style={{ fontSize: 13.5 }}>Folders ({folderCounts.length})</b>
                  {selectionMode && (
                    <span
                      style={{ color: 'var(--tg-blue)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                      onClick={() => {
                        const allF = allFolderPaths.every((fp) => selectedFolders.includes(fp));
                        setSelectedFolders(allF ? [] : allFolderPaths);
                      }}
                    >
                      {allFolderPaths.every((fp) => selectedFolders.includes(fp)) ? 'Unselect folders' : 'Select all folders'}
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {folderCounts.map(([name, cnt]) => {
                    const fp = prefix + name;
                    const isSel = selectedFolders.includes(fp);
                    const c = hexColor(folderColors[fp] ?? FOLDER_COLORS[0]);
                    return (
                      <div
                        key={fp}
                        className="glass-card"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 12,
                          padding: 14,
                          cursor: 'pointer',
                          border: isSel ? '2px solid var(--ink-black)' : undefined,
                        }}
                        onClick={() => {
                          if (selectionMode) {
                            setSelectedFolders((prev) => (isSel ? prev.filter((x) => x !== fp) : [...prev, fp]));
                          } else {
                            setPath(fp);
                          }
                        }}
                      >
                        {selectionMode && (
                          <div
                            style={{
                              width: 22,
                              height: 22,
                              borderRadius: '50%',
                              background: isSel ? 'var(--ink-black)' : 'var(--subtle-bg)',
                              color: '#fff',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: 12,
                            }}
                          >
                            {isSel ? '✓' : ''}
                          </div>
                        )}
                        <FolderSvg color={c} size={26} />
                        <div style={{ flex: 1 }}>
                          <div style={{ fontWeight: 600 }}>{name}</div>
                          <div style={{ fontSize: 12, color: 'var(--soft-text)' }}>{cnt} files</div>
                        </div>
                        {!selectionMode && (
                          <button
                            className="pill-btn"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              setFolderMenuPath(fp);
                            }}
                          >
                            ⋮
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {currentFiles.length > fileLimit && (
                    <button className="primary-btn secondary" onClick={() => setFileLimit((l) => l + 150)}>
                      Show more ({currentFiles.length - fileLimit} remaining)
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Files */}
            {currentFiles.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                  <b style={{ fontSize: 13.5 }}>Files ({currentFiles.length})</b>
                  {selectionMode && (
                    <span
                      style={{ color: 'var(--tg-blue)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                      onClick={() => {
                        const allF = allFileIds.every((id) => selectedFiles.includes(id));
                        setSelectedFiles(allF ? [] : allFileIds);
                      }}
                    >
                      {allFileIds.every((id) => selectedFiles.includes(id)) ? 'Unselect files' : 'Select all files'}
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {currentFiles.slice(0, fileLimit).map((e) => {
                    const isSel = selectedFiles.includes(e.msgId);
                    const isStar = starred.includes(e.msgId);
                    return (
                      <div
                        key={e.msgId}
                        className="glass-card"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 12,
                          padding: 14,
                          cursor: 'pointer',
                          border: isSel ? '2px solid var(--ink-black)' : undefined,
                        }}
                        onClick={() => {
                          if (selectionMode) {
                            setSelectedFiles((prev) => (isSel ? prev.filter((x) => x !== e.msgId) : [...prev, e.msgId]));
                          } else if (canPreview(e)) {
                            openPreview(e);
                          } else {
                            setPickedFile(e);
                          }
                        }}
                      >
                        {selectionMode && (
                          <div
                            style={{
                              width: 22,
                              height: 22,
                              borderRadius: '50%',
                              background: isSel ? 'var(--ink-black)' : 'var(--subtle-bg)',
                              color: '#fff',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: 12,
                            }}
                          >
                            {isSel ? '✓' : ''}
                          </div>
                        )}
                        <div style={{ fontSize: 22 }}>{fileIcon(e.mime)}</div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.name}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--soft-text)' }}>
                            {formatBytes(e.size)} · {new Date(e.date).toLocaleDateString()}
                          </div>
                        </div>
                        {!selectionMode && (
                          <>
                            <span
                              style={{ fontSize: 18, color: isStar ? '#eab308' : 'var(--hint-text)', padding: '0 6px' }}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                setStarred((prev) => (isStar ? prev.filter((x) => x !== e.msgId) : [...prev, e.msgId]));
                              }}
                            >
                              {isStar ? '★' : '☆'}
                            </span>
                            <button
                              className="pill-btn"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                setPickedFile(e);
                              }}
                            >
                              ⋮
                            </button>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {selectionMode && (
              <div className="glass-card" style={{ position: 'sticky', bottom: 80, display: 'flex', gap: 10, padding: 12 }}>
                <button
                  className="primary-btn"
                  disabled={totalSelected === 0}
                  onClick={async () => {
                    const selF = [...selectedFolders];
                    const selFiles = currentFiles.filter((f) => selectedFiles.includes(f.msgId));
                    setSelectionMode(false);
                    setSelectedFolders([]);
                    setSelectedFiles([]);
                    if (selF.length > 0) {
                      await tg.downloadFoldersZip(selF, entries, prefix, setStatusMsg);
                      setStatusMsg(null);
                    }
                    for (const f of selFiles) {
                      setStatusMsg(`Downloading ${f.name}…`);
                      await tg.downloadEntryToDisk(f);
                    }
                    setStatusMsg(null);
                  }}
                >
                  {selectedFolders.length > 0 ? `⬇ Download ZIP (${totalSelected})` : `⬇ Download (${selectedFiles.length})`}
                </button>
                <button
                  className="primary-btn danger"
                  disabled={totalSelected === 0}
                  onClick={() => {
                    setBatchConfirm(false);
                    setBatchDeleting(true);
                  }}
                >
                  🗑 Delete ({totalSelected})
                </button>
              </div>
            )}
          </div>
        )}

        {tab === 3 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <input className="input-box" placeholder="🔍 Search files and folders…" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto' }}>
              {['All', 'Starred', 'Images', 'Videos', 'Docs', 'Audio'].map((f) => (
                <button key={f} className={`pill-btn ${searchFilter === f ? 'active' : ''}`} onClick={() => setSearchFilter(f)}>
                  {f}
                </button>
              ))}
            </div>
            {entries
              .filter((e) => {
                const q = searchQuery.toLowerCase();
                const matchQ = !q || e.name.toLowerCase().includes(q) || e.topic.toLowerCase().includes(q);
                const matchF =
                  searchFilter === 'All' ||
                  (searchFilter === 'Starred' && starred.includes(e.msgId)) ||
                  (searchFilter === 'Images' && e.mime.startsWith('image/')) ||
                  (searchFilter === 'Videos' && e.mime.startsWith('video/')) ||
                  (searchFilter === 'Audio' && e.mime.startsWith('audio/')) ||
                  (searchFilter === 'Docs' && !e.mime.startsWith('image/') && !e.mime.startsWith('video/') && !e.mime.startsWith('audio/'));
                return matchQ && matchF;
              })
              .map((e) => (
                <div key={e.msgId} className="glass-card" style={{ display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }} onClick={() => (canPreview(e) ? openPreview(e) : setPickedFile(e))}>
                  <span style={{ fontSize: 20 }}>{fileIcon(e.mime)}</span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>{e.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--soft-text)' }}>
                      {formatBytes(e.size)} · {e.topic || 'Telegram Cloud'}
                    </div>
                  </div>
                </div>
              ))}
          </div>
        )}

        {tab === 4 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 26, fontWeight: 800 }}>Settings</div>
            <div className="glass-card">
              <div style={{ fontWeight: 700, fontSize: 17 }}>{me?.name || 'Telegram User'}</div>
              {me?.username && <div style={{ color: 'var(--soft-text)', fontSize: 13 }}>@{me.username}</div>}
              {me?.phone && <div style={{ color: 'var(--soft-text)', fontSize: 13 }}>+{me.phone}</div>}
            </div>
            <div className="glass-card">
              <div style={{ fontWeight: 700, fontSize: 15 }}>Privacy & Browser Tip</div>
              <div style={{ fontSize: 12.5, color: 'var(--soft-text)', marginTop: 4, lineHeight: 1.5 }}>
                Your files and session stay strictly inside your own Telegram account. For 2 GB+ downloads on PC, Chrome or Microsoft Edge is recommended for direct disk streaming.
              </div>
            </div>
            <button className="primary-btn" onClick={() => syncAfterReady()}>
              ↻ Restore / Sync from Telegram
            </button>
            <button
              className="primary-btn danger"
              onClick={async () => {
                await tg.logout();
                setEntries([]);
                setExtraFolders([]);
                setFolderColors({});
                setStarred([]);
                setQueue([]);
                setMe(null);
                setPath('');
                setTab(0);
                setAuth('PHONE');
              }}
            >
              Sign out
            </button>
          </div>
        )}
      </div>

      {statusMsg && (
        <div style={{ position: 'sticky', bottom: 130, margin: '0 16px', background: 'var(--ink-black)', color: '#fff', padding: '10px 14px', borderRadius: 14, fontSize: 12.5 }}>
          {statusMsg}
        </div>
      )}

      {error && (
        <div
          onClick={() => setError(null)}
          style={{ position: 'sticky', bottom: 130, margin: '0 16px', background: '#fee2e2', color: 'var(--error-red)', padding: '10px 14px', borderRadius: 14, fontSize: 12.5, cursor: 'pointer' }}
        >
          {error} (tap to dismiss)
        </div>
      )}

      {/* Upload Summary Bar */}
      {queue.length > 0 && !hideUploadBar && (
        <div
          className="glass-card"
          style={{ position: 'sticky', bottom: 72, margin: '0 16px 8px', padding: 12, cursor: 'pointer', zIndex: 25 }}
          onClick={() => setShowUploadsSheet(true)}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <b style={{ fontSize: 13.5 }}>
                Queue {queue.length} · Uploading {queue.filter((q) => q.status === 'UPLOADING').length} · Waiting {queue.filter((q) => q.status === 'WAITING').length} · Done {queue.filter((q) => q.status === 'DONE').length}
              </b>
            </div>
            <button
              className="pill-btn"
              onClick={(ev) => {
                ev.stopPropagation();
                setHideUploadBar(true);
              }}
            >
              ⌄
            </button>
          </div>
        </div>
      )}

      {/* Bottom Navigation */}
      <div className="bottom-nav">
        {[
          { id: 0, label: 'Home', icon: '⌂' },
          { id: 1, label: 'Backup', icon: '☁' },
          { id: 2, label: 'Cloud', icon: '📁' },
          { id: 3, label: 'Search', icon: '🔍' },
          { id: 4, label: 'Settings', icon: '⚙' },
        ].map((n) => (
          <button key={n.id} className={`nav-item ${tab === n.id ? 'active' : ''}`} onClick={() => setTab(n.id)}>
            <span style={{ fontSize: 17 }}>{n.icon}</span>
            <span>{n.label}</span>
          </button>
        ))}
      </div>

      {/* FAB on Cloud tab */}
      {tab === 2 && !selectionMode && (
        <button className="fab-btn" onClick={() => setFabOpen((o) => !o)}>
          {fabOpen ? '×' : '+'}
        </button>
      )}

      {fabOpen && (
        <div className="modal-backdrop" onClick={() => setFabOpen(false)}>
          <div className="glass-card" style={{ width: 240, display: 'flex', flexDirection: 'column', gap: 8 }} onClick={(e) => e.stopPropagation()}>
            <button className="primary-btn" onClick={() => { setFabOpen(false); triggerPickFiles(path); }}>
              ☁ Upload Files
            </button>
            <button className="primary-btn secondary" onClick={() => { setFabOpen(false); triggerPickFolder(path); }}>
              🗂 Upload PC Folder
            </button>
            <button className="primary-btn secondary" onClick={() => { setFabOpen(false); setFolderNameInput(''); setCreatingFolder(true); }}>
              📁 New Folder
            </button>
          </div>
        </div>
      )}

      {/* Create / Edit Folder Modal */}
      {(creatingFolder || editingFolderPath) && (
        <div className="modal-backdrop">
          <div className="glass-card" style={{ width: '100%', maxWidth: 400, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <b style={{ fontSize: 18 }}>{editingFolderPath ? 'Rename / Colour' : 'New cloud folder'}</b>
            <input className="input-box" placeholder="Folder name" value={folderNameInput} onChange={(e) => setFolderNameInput(e.target.value)} />
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {FOLDER_COLORS.map((c) => (
                <div
                  key={c}
                  onClick={() => setFolderColorInput(c)}
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: '50%',
                    background: hexColor(c),
                    border: folderColorInput === c ? '3px solid var(--ink-black)' : '2px solid transparent',
                    cursor: 'pointer',
                  }}
                />
              ))}
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="primary-btn secondary" onClick={() => { setCreatingFolder(false); setEditingFolderPath(null); }}>
                Cancel
              </button>
              <button
                className="primary-btn"
                onClick={async () => {
                  const clean = folderNameInput.trim().replace(/\//g, '_');
                  if (!clean) return;
                  if (editingFolderPath) {
                    const parent = editingFolderPath.includes('/') ? editingFolderPath.slice(0, editingFolderPath.lastIndexOf('/')) : '';
                    const newFull = parent ? `${parent}/${clean}` : clean;
                    await tg.renameFolder(editingFolderPath, newFull);
                    setExtraFolders((prev) => prev.map((f) => (f === editingFolderPath ? newFull : f)));
                    setEntries((prev) => prev.map((e) => (e.topic === editingFolderPath ? { ...e, topic: newFull } : e)));
                    setFolderColors((prev) => ({ ...prev, [newFull]: folderColorInput }));
                    setEditingFolderPath(null);
                  } else {
                    const full = prefix + clean;
                    await tg.ensureTopic(full);
                    setExtraFolders((prev) => Array.from(new Set([...prev, full])));
                    setFolderColors((prev) => ({ ...prev, [full]: folderColorInput }));
                    setCreatingFolder(false);
                  }
                }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Folder 3-dot Menu */}
      {folderMenuPath && (
        <div className="modal-backdrop" onClick={() => setFolderMenuPath(null)}>
          <div className="glass-card" style={{ width: '100%', maxWidth: 400, display: 'flex', flexDirection: 'column', gap: 8 }} onClick={(e) => e.stopPropagation()}>
            <b style={{ fontSize: 17 }}>{folderMenuPath.split('/').pop()}</b>
            <button
              className="primary-btn secondary"
              onClick={() => {
                setFolderNameInput(folderMenuPath.split('/').pop() || '');
                setFolderColorInput(folderColors[folderMenuPath] ?? FOLDER_COLORS[0]);
                setEditingFolderPath(folderMenuPath);
                setFolderMenuPath(null);
              }}
            >
              Rename or change colour
            </button>
            <button
              className="primary-btn"
              onClick={async () => {
                const target = folderMenuPath;
                setFolderMenuPath(null);
                await tg.downloadFoldersZip([target], entries, prefix, setStatusMsg);
                setStatusMsg(null);
              }}
            >
              ⬇ Download folder as ZIP
            </button>
            <button
              className="primary-btn danger"
              onClick={async () => {
                const target = folderMenuPath;
                setFolderMenuPath(null);
                await tg.deleteFolders([target]);
                setEntries((prev) => prev.filter((e) => e.topic !== target && !e.topic.startsWith(`${target}/`)));
                setExtraFolders((prev) => prev.filter((f) => f !== target && !f.startsWith(`${target}/`)));
              }}
            >
              Delete folder
            </button>
          </div>
        </div>
      )}

      {/* Batch Delete Confirmation */}
      {batchDeleting && (
        <div className="modal-backdrop">
          <div className="glass-card" style={{ width: '100%', maxWidth: 420, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <b style={{ fontSize: 18 }}>Delete {totalSelected} selected item(s)?</b>
            <div style={{ fontSize: 13, color: 'var(--soft-text)' }}>
              This permanently deletes the selected folders/files from your Telegram account across all devices.
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--subtle-bg)', padding: 10, borderRadius: 12 }}>
              <input type="checkbox" checked={batchConfirm} onChange={(e) => setBatchConfirm(e.target.checked)} />
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>I understand these items will be deleted</span>
            </label>
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="primary-btn secondary" onClick={() => setBatchDeleting(false)}>
                Cancel
              </button>
              <button
                className="primary-btn danger"
                disabled={!batchConfirm}
                onClick={async () => {
                  const selF = [...selectedFolders];
                  const selFiles = currentFiles.filter((f) => selectedFiles.includes(f.msgId));
                  setBatchDeleting(false);
                  setSelectionMode(false);
                  setSelectedFolders([]);
                  setSelectedFiles([]);
                  if (selF.length > 0) {
                    await tg.deleteFolders(selF);
                    setEntries((prev) => prev.filter((e) => !selF.some((fp) => e.topic === fp || e.topic.startsWith(`${fp}/`))));
                    setExtraFolders((prev) => prev.filter((f) => !selF.some((fp) => f === fp || f.startsWith(`${fp}/`))));
                  }
                  if (selFiles.length > 0) {
                    await tg.deleteFiles(selFiles);
                    const ids = new Set(selFiles.map((x) => x.msgId));
                    setEntries((prev) => prev.filter((e) => !ids.has(e.msgId)));
                  }
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* File Options Modal */}
      {pickedFile && (
        <div className="modal-backdrop" onClick={() => setPickedFile(null)}>
          <div className="glass-card" style={{ width: '100%', maxWidth: 400, display: 'flex', flexDirection: 'column', gap: 8 }} onClick={(e) => e.stopPropagation()}>
            <b style={{ fontSize: 17 }}>{pickedFile.name}</b>
            <div style={{ fontSize: 12.5, color: 'var(--soft-text)', marginBottom: 6 }}>{formatBytes(pickedFile.size)}</div>
            {canPreview(pickedFile) && (
              <button className="primary-btn" onClick={() => { const f = pickedFile; setPickedFile(null); openPreview(f); }}>
                Preview in browser
              </button>
            )}
            <button
              className="primary-btn secondary"
              onClick={async () => {
                const f = pickedFile;
                setPickedFile(null);
                setStatusMsg(`Downloading ${f.name}…`);
                await tg.downloadEntryToDisk(f, (p) => setStatusMsg(`Downloading ${f.name} (${p}%)`));
                setStatusMsg(null);
              }}
            >
              ⬇ Download
            </button>
            <button
              className="primary-btn danger"
              onClick={async () => {
                const f = pickedFile;
                setPickedFile(null);
                await tg.deleteFiles([f]);
                setEntries((prev) => prev.filter((e) => e.msgId !== f.msgId));
              }}
            >
              Delete from Telegram
            </button>
          </div>
        </div>
      )}

      {/* In-App Preview Modal */}
      {previewEntry && (
        <div className="modal-backdrop" style={{ background: 'rgba(0,0,0,0.92)', flexDirection: 'column', padding: 0 }}>
          <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 20px', color: '#fff' }}>
            <button className="pill-btn" onClick={closePreview}>← Back</button>
            <span style={{ fontWeight: 600, maxWidth: '60%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{previewEntry.name}</span>
            <button className="pill-btn" onClick={() => tg.downloadEntryToDisk(previewEntry)}>⬇</button>
          </div>
          <div style={{ flex: 1, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'auto', padding: 12 }}>
            {!previewUrl ? (
              <div style={{ color: '#fff' }}>Loading preview… {previewProgress}%</div>
            ) : previewEntry.mime.startsWith('image/') ? (
              <img src={previewUrl} alt={previewEntry.name} style={{ maxWidth: '100%', maxHeight: '85vh', borderRadius: 12 }} />
            ) : previewEntry.mime.startsWith('video/') ? (
              <video src={previewUrl} controls autoPlay style={{ maxWidth: '100%', maxHeight: '85vh' }} />
            ) : previewEntry.mime.startsWith('audio/') ? (
              <audio src={previewUrl} controls autoPlay />
            ) : (
              <iframe src={previewUrl} title={previewEntry.name} style={{ width: '100%', height: '85vh', border: 'none', background: '#fff', borderRadius: 12 }} />
            )}
          </div>
        </div>
      )}

      {/* Uploads Bottom Sheet */}
      {showUploadsSheet && (
        <div className="sheet-backdrop" onClick={() => setShowUploadsSheet(false)}>
          <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ width: 42, height: 4, background: '#d6d5d0', borderRadius: 2, margin: '0 auto 12px', cursor: 'pointer' }} onClick={() => setShowUploadsSheet(false)} />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <b style={{ fontSize: 20 }}>Uploads</b>
                <div style={{ fontSize: 12, color: 'var(--soft-text)' }}>
                  Total {queue.length} · Done {queue.filter((q) => q.status === 'DONE').length}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className="pill-btn"
                  onClick={() => {
                    tg.pauseCurrentUpload();
                    setQueue((prev) => prev.map((q) => (q.status === 'WAITING' || q.status === 'UPLOADING' ? { ...q, status: 'PAUSED' } : q)));
                  }}
                >
                  Pause all
                </button>
                <button
                  className="pill-btn"
                  onClick={() => setQueue((prev) => prev.map((q) => (q.status === 'PAUSED' || q.status === 'FAILED' ? { ...q, status: 'WAITING' } : q)))}
                >
                  Resume all
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, margin: '12px 0' }}>
              {['All', 'Uploading', 'Done'].map((lbl, idx) => (
                <button key={lbl} className={`pill-btn ${sheetFilter === idx ? 'active' : ''}`} onClick={() => setSheetFilter(idx)}>
                  {lbl}
                </button>
              ))}
            </div>

            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {queue
                .filter((q) => (sheetFilter === 1 ? q.status !== 'DONE' : sheetFilter === 2 ? q.status === 'DONE' : true))
                .map((q) => {
                  const pct = q.totalBytes > 0 ? Math.min(100, Math.round((q.uploadedBytes / q.totalBytes) * 100)) : 0;
                  return (
                    <div key={q.id} style={{ background: 'var(--paper-bg)', borderRadius: 16, padding: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div style={{ fontWeight: 600, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '75%' }}>
                          {q.name}
                        </div>
                        <span style={{ fontSize: 12, fontWeight: 700 }}>{q.status === 'DONE' ? 'Done' : `${pct}%`}</span>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--soft-text)', marginTop: 2 }}>
                        {q.topic || 'Cloud'} · {formatBytes(q.uploadedBytes)} / {formatBytes(q.totalBytes)}
                      </div>
                    </div>
                  );
                })}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12 }}>
              <button className="pill-btn" onClick={() => setShowUploadsSheet(false)}>Close</button>
              <button className="pill-btn" onClick={() => setQueue((prev) => prev.filter((q) => q.status !== 'DONE'))}>
                Clear finished
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

'use client';

import { useState, useRef, useEffect } from 'react';
import JSZip from 'jszip';

interface CookieInfo {
  email?: string;
  plan?: string;
  quality?: string;
  country?: string;
}

interface CheckResult {
  filename: string;
  status: 'LIVE' | 'DEAD' | 'INVALID' | 'ERROR' | 'UNKNOWN';
  message: string;
  info: CookieInfo;
}

type FilterType = 'all' | 'live' | 'dead' | 'error';
type TabType = 'upload' | 'paste';

export default function Home() {
  const [tab, setTab] = useState<TabType>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [cookieText, setCookieText] = useState('');
  const [threads, setThreads] = useState(5);
  const [loading, setLoading] = useState(false);
  const [loadingText, setLoadingText] = useState('Scanning cookies...');
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [results, setResults] = useState<CheckResult[]>([]);
  const [stats, setStats] = useState({ total: 0, live: 0, dead: 0, error: 0 });
  const [filter, setFilter] = useState<FilterType>('all');
  const [toast, setToast] = useState<{ msg: string; type: 'info' | 'error' | 'success' } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const showToast = (msg: string, type: 'info' | 'error' | 'success' = 'info') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3000);
  };

  const handleFileSelect = (file: File) => {
    setSelectedFile(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files.length > 0) {
      handleFileSelect(e.dataTransfer.files[0]);
    }
  };

  // Client-side ZIP extraction
  const extractZipCookies = async (file: File): Promise<Array<{ filename: string; content: string }>> => {
    setLoadingText('Extracting archive...');
    const zip = await JSZip.loadAsync(file);
    const cookies: Array<{ filename: string; content: string }> = [];

    for (const [path, entry] of Object.entries(zip.files)) {
      if (entry.dir) continue;
      try {
        const content = await entry.async('string');
        // Quick check if it's a Netflix cookie
        const head = content.slice(0, 3000);
        if (head.includes('.netflix.com') && (head.includes('NetflixId') || head.includes('SecureNetflixId'))) {
          const filename = path.split('/').pop() || path;
          cookies.push({ filename, content });
        }
      } catch (e) {
        // Skip unreadable files
      }
    }

    return cookies;
  };

  const startCheck = async () => {
    setResults([]);
    setStats({ total: 0, live: 0, dead: 0, error: 0 });

    let cookiesToCheck: Array<{ filename: string; content: string }> = [];

    if (tab === 'upload') {
      if (!selectedFile) {
        showToast('Pilih file dulu', 'error');
        return;
      }

      setLoading(true);
      const ext = selectedFile.name.toLowerCase().split('.').pop();

      if (ext === 'zip') {
        try {
          cookiesToCheck = await extractZipCookies(selectedFile);
        } catch (e: any) {
          showToast('Gagal extract ZIP: ' + e.message, 'error');
          setLoading(false);
          return;
        }
      } else if (ext === 'rar' || ext === '7z') {
        showToast('Format RAR/7z belum didukung di browser. Pakai ZIP atau paste cookie.', 'error');
        setLoading(false);
        return;
      } else {
        // Single text file
        try {
          const content = await selectedFile.text();
          if (content.includes('.netflix.com')) {
            cookiesToCheck.push({ filename: selectedFile.name, content });
          }
        } catch (e) {
          showToast('Gagal baca file', 'error');
          setLoading(false);
          return;
        }
      }
    } else {
      // Paste mode
      if (!cookieText.trim()) {
        showToast('Paste cookie dulu', 'error');
        return;
      }
      setLoading(true);
      const blocks = cookieText.split(/\n?={3,}\n?/);
      blocks.forEach((block, i) => {
        const trimmed = block.trim();
        if (trimmed && trimmed.includes('.netflix.com')) {
          cookiesToCheck.push({ filename: `pasted_${i + 1}.txt`, content: trimmed });
        }
      });
    }

    if (cookiesToCheck.length === 0) {
      showToast('Tidak ada cookie Netflix yang valid ditemukan', 'error');
      setLoading(false);
      return;
    }

    // Send to API in chunks (to avoid Vercel 4.5MB body limit)
    setLoadingText(`Checking ${cookiesToCheck.length} cookies...`);
    setProgress({ current: 0, total: cookiesToCheck.length });

    const allResults: CheckResult[] = [];
    let live = 0, dead = 0, error = 0;
    const chunkSize = 10; // 10 cookies per API call

    for (let i = 0; i < cookiesToCheck.length; i += chunkSize) {
      const chunk = cookiesToCheck.slice(i, i + chunkSize);
      const combinedText = chunk.map(c => c.content).join('\n===\n');

      try {
        const formData = new FormData();
        formData.append('cookie_text', combinedText);
        formData.append('threads', threads.toString());

        const resp = await fetch('/api/check', { method: 'POST', body: formData });
        const data = await resp.json();

        if (data.error) {
          showToast(data.error, 'error');
        } else if (data.results) {
          // Remap filenames back to original
          const remapped = data.results.map((r: CheckResult, idx: number) => ({
            ...r,
            filename: chunk[idx]?.filename || r.filename,
          }));
          allResults.push(...remapped);
          live += data.live;
          dead += data.dead;
          error += data.error;

          // Live update
          setResults([...allResults].sort(sortResults));
          setStats({ total: allResults.length, live, dead, error });
          setProgress({ current: allResults.length, total: cookiesToCheck.length });
        }
      } catch (e: any) {
        showToast('Network error: ' + e.message, 'error');
      }
    }

    setLoading(false);
    showToast(`${live} LIVE · ${dead} DEAD · ${error} ERROR`, 'info');
  };

  const sortResults = (a: CheckResult, b: CheckResult) => {
    const order = (s: string) => s === 'LIVE' ? 0 : s === 'DEAD' ? 1 : 2;
    return order(a.status) - order(b.status) || a.filename.localeCompare(b.filename);
  };

  const filtered = results.filter(r => {
    if (filter === 'all') return true;
    if (filter === 'live') return r.status === 'LIVE';
    if (filter === 'dead') return r.status === 'DEAD';
    if (filter === 'error') return !['LIVE', 'DEAD'].includes(r.status);
    return true;
  });

  const copyAllLive = async () => {
    const liveOnly = results.filter(r => r.status === 'LIVE');
    if (liveOnly.length === 0) return;
    const text = liveOnly.map(r => {
      const i = r.info;
      return `[${i.quality || '?'}] ${i.email || '?'} | ${i.plan || '?'} | ${i.country || '?'} | ${r.filename}`;
    }).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 2000);
    } catch {
      showToast('Gagal copy', 'error');
    }
  };

  return (
    <div className="flex items-start justify-center min-h-[100dvh] p-4 pt-10 md:pt-16">
      {toast && (
        <div className={`toast px-4 py-3 text-sm ${
          toast.type === 'error' ? 'alert-dead' :
          toast.type === 'success' ? 'alert-live' :
          'alert-info'
        }`}>{toast.msg}</div>
      )}

      <div className="w-full max-w-3xl">
        {/* Header */}
        <div className="fade-in mb-8" style={{ animationDelay: '0.05s' }}>
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-[#e50914] flex items-center justify-center shadow-lg shadow-red-600/15">
              <i className="fas fa-play text-white text-[11px] ml-0.5"></i>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">COOKIE<span className="text-red-600">CHECK</span></h1>
            <div className="ml-auto flex items-center gap-1.5">
              <span className="status-dot live"></span>
              <span className="text-white/20 text-[10px] uppercase tracking-[0.15em] font-medium">v1.0</span>
            </div>
          </div>
          <p className="text-white/20 text-xs ml-[52px]">Netflix Cookie Validator — Extract, Check, Sort</p>
        </div>

        {/* Main Card */}
        <div className="glass-card p-5 md:p-6 fade-in mb-6" style={{ animationDelay: '0.1s' }}>
          {/* Tabs */}
          <div className="flex gap-1 mb-6 bg-white/[0.02] rounded-lg p-1">
            <button onClick={() => setTab('upload')} className={`tab-btn flex-1 ${tab === 'upload' ? 'active' : ''}`}>
              <i className="fas fa-cloud-arrow-up mr-1.5 text-[11px]"></i>Upload File
            </button>
            <button onClick={() => setTab('paste')} className={`tab-btn flex-1 ${tab === 'paste' ? 'active' : ''}`}>
              <i className="fas fa-paste mr-1.5 text-[11px]"></i>Paste Cookie
            </button>
          </div>

          {tab === 'upload' ? (
            <div>
              <label className="text-[10px] text-white/20 uppercase tracking-[0.2em] font-medium mb-2 block">
                Upload ZIP or Cookie File
              </label>
              <div
                className={`drop-zone p-8 text-center ${dragOver ? 'drag-over' : ''}`}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".zip,.txt"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && handleFileSelect(e.target.files[0])}
                />
                {selectedFile ? (
                  <div>
                    <i className="fas fa-file-archive text-3xl text-red-500/50 mb-2 block"></i>
                    <p className="text-sm text-white/50 font-medium">{selectedFile.name}</p>
                    <p className="text-[10px] text-white/20 mt-1">Klik untuk ganti file</p>
                  </div>
                ) : (
                  <div>
                    <i className="fas fa-cloud-arrow-up text-4xl text-white/10 mb-3 block"></i>
                    <p className="text-sm text-white/30 font-medium mb-1">Drop ZIP/TXT di sini atau klik</p>
                    <p className="text-[11px] text-white/15">ZIP · TXT — extracted di browser</p>
                  </div>
                )}
              </div>
              <p className="text-[10px] text-white/15 mt-2">
                <i className="fas fa-info-circle mr-1"></i>
                RAR/7z gak didukung Vercel — convert ke ZIP dulu, atau paste cookie langsung
              </p>
              <div className="flex items-center gap-3 mt-4">
                <label className="text-[10px] text-white/15 uppercase tracking-[0.15em] font-medium">Concurrency</label>
                <select
                  value={threads}
                  onChange={(e) => setThreads(parseInt(e.target.value))}
                  className="nf-input px-3 py-1.5 text-xs rounded-lg"
                >
                  <option value={1}>1</option>
                  <option value={3}>3</option>
                  <option value={5}>5</option>
                  <option value={10}>10</option>
                </select>
              </div>
            </div>
          ) : (
            <div>
              <label className="text-[10px] text-white/20 uppercase tracking-[0.2em] font-medium mb-2 block">
                Netscape Cookie Format
              </label>
              <textarea
                value={cookieText}
                onChange={(e) => setCookieText(e.target.value)}
                placeholder=".netflix.com&#9;TRUE&#9;/&#9;TRUE&#9;1805651112&#9;NetflixId&#9;v8c3...
.netflix.com&#9;TRUE&#9;/&#9;TRUE&#9;1805651112&#9;SecureNetflixId&#9;AAABBB...

=== Next Cookie ===

.netflix.com&#9;TRUE&#9;/&#9;TRUE&#9;1805651112&#9;NetflixId&#9;xyz..."
                className="nf-input w-full px-4 py-3.5 text-sm font-mono resize-y"
                style={{ minHeight: '180px', lineHeight: 1.6 }}
              />
              <p className="text-[10px] text-white/15 mt-2">Pisahkan multiple cookies dengan <code className="text-white/25">===</code></p>
            </div>
          )}

          <button onClick={startCheck} disabled={loading} className="btn-netflix w-full py-3.5 mt-5 text-sm">
            {loading ? (
              <span><i className="fas fa-spinner fa-spin mr-2"></i>Checking...</span>
            ) : (
              <span><i className="fas fa-magnifying-glass mr-2 text-[11px]"></i>CHECK COOKIES</span>
            )}
          </button>

          {loading && (
            <div className="mt-5">
              <div className="flex items-center justify-center gap-3 mb-3">
                <div className="spinner"></div>
                <span className="text-sm text-white/30">{loadingText}</span>
              </div>
              {progress.total > 0 && (
                <>
                  <div style={{ height: 3, background: 'rgba(255,255,255,0.06)', borderRadius: 2, overflow: 'hidden' }}>
                    <div style={{
                      height: '100%',
                      background: '#e50914',
                      width: `${(progress.current / progress.total) * 100}%`,
                      transition: 'width 0.3s ease-out',
                    }}></div>
                  </div>
                  <p className="text-center text-[10px] text-white/15 mt-2">
                    {progress.current} / {progress.total}
                  </p>
                </>
              )}
            </div>
          )}
        </div>

        {/* Results */}
        {results.length > 0 && (
          <div className="fade-in" style={{ animationDelay: '0.05s' }}>
            <div className="grid grid-cols-4 gap-3 mb-4">
              <div className="glass-card-inner p-3 text-center">
                <p className="text-[10px] text-white/20 uppercase tracking-[0.15em] mb-1">Total</p>
                <p className="text-xl font-bold text-white/60">{stats.total}</p>
              </div>
              <div className="glass-card-inner p-3 text-center" style={{ border: '1px solid rgba(34, 197, 94, 0.1)' }}>
                <p className="text-[10px] text-green-400/40 uppercase tracking-[0.15em] mb-1">Live</p>
                <p className="text-xl font-bold text-green-400">{stats.live}</p>
              </div>
              <div className="glass-card-inner p-3 text-center" style={{ border: '1px solid rgba(239, 68, 68, 0.1)' }}>
                <p className="text-[10px] text-red-400/40 uppercase tracking-[0.15em] mb-1">Dead</p>
                <p className="text-xl font-bold text-red-400">{stats.dead}</p>
              </div>
              <div className="glass-card-inner p-3 text-center" style={{ border: '1px solid rgba(245, 158, 11, 0.1)' }}>
                <p className="text-[10px] text-yellow-400/40 uppercase tracking-[0.15em] mb-1">Error</p>
                <p className="text-xl font-bold text-yellow-400">{stats.error}</p>
              </div>
            </div>

            <div className="flex gap-2 mb-3 flex-wrap">
              {(['all', 'live', 'dead', 'error'] as FilterType[]).map(f => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`btn-ghost text-[11px] px-4 py-1.5 ${filter === f ? 'active' : ''}`}
                >
                  {f !== 'all' && <span className={`status-dot ${f} inline-block mr-1.5`}></span>}
                  {f.charAt(0).toUpperCase() + f.slice(1)}
                </button>
              ))}
              {stats.live > 0 && (
                <button
                  onClick={copyAllLive}
                  className={`btn-ghost text-[11px] px-4 py-1.5 ml-auto ${copiedAll ? 'active' : ''}`}
                >
                  <i className={`fas ${copiedAll ? 'fa-check' : 'fa-copy'} mr-1.5`}></i>
                  {copiedAll ? 'Copied!' : 'Copy All Live'}
                </button>
              )}
            </div>

            <div className="glass-card overflow-hidden">
              <div className="flex items-center gap-3 px-5 py-3 border-b border-white/5 text-[10px] text-white/15 uppercase tracking-[0.1em] font-medium">
                <span className="w-5"></span>
                <span className="flex-1">File / Account</span>
                <span className="w-16 text-center">Plan</span>
                <span className="w-12 text-center">Quality</span>
                <span className="w-12 text-right">Country</span>
                <span className="w-16 text-right">Status</span>
              </div>
              <div className="max-h-[500px] overflow-y-auto">
                {filtered.length === 0 ? (
                  <div className="p-8 text-center text-white/10">
                    <i className="fas fa-inbox text-3xl mb-2 block"></i>
                    <p className="text-xs">No results</p>
                  </div>
                ) : (
                  filtered.map((r, i) => {
                    const isLive = r.status === 'LIVE';
                    const isDead = r.status === 'DEAD';
                    const statusClass = isLive ? 'live' : isDead ? 'dead' : 'error';
                    const badgeClass = isLive ? 'badge-live' : isDead ? 'badge-dead' : 'badge-error';
                    return (
                      <div key={i} className="result-row flex items-center gap-3 px-5 py-3 text-sm">
                        <span className={`status-dot ${statusClass}`}></span>
                        <div className="flex-1 min-w-0">
                          <p className="text-white/60 text-xs font-medium truncate" title={r.filename}>{r.filename}</p>
                          {isLive && r.info.email && (
                            <p className="text-white/25 text-[11px] truncate">{r.info.email}</p>
                          )}
                          {!isLive && (
                            <p className="text-white/15 text-[10px]">{r.message}</p>
                          )}
                        </div>
                        <span className="w-16 text-center">
                          {r.info.plan ? <span className="badge badge-plan">{r.info.plan}</span> : <span className="text-white/10 text-[10px]">—</span>}
                        </span>
                        <span className="w-12 text-center">
                          {r.info.quality ? <span className="badge badge-quality">{r.info.quality}</span> : <span className="text-white/10 text-[10px]">—</span>}
                        </span>
                        <span className="w-12 text-right">
                          <span className="text-white/30 text-[11px] uppercase font-medium">{r.info.country || '—'}</span>
                        </span>
                        <span className="w-16 text-right">
                          <span className={`badge ${badgeClass}`}>{r.status}</span>
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}

        <p className="text-center mt-6 mb-8 text-[10px] text-white/10 tracking-[0.15em]">
          Based on <a href="https://github.com/dukunline-cyber/netflix-checker" target="_blank" rel="noopener" className="text-white/15 hover:text-white/25 transition-colors">dukunline-cyber/netflix-checker</a>
        </p>
      </div>
    </div>
  );
}
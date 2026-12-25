import React, { useEffect, useState } from 'react';
import { Shield, Smartphone, RefreshCw, Trash2, CheckCircle2, XCircle, Download, Power } from 'lucide-react';
import { api } from '../api';

interface LanConfig {
  listenerEnabled: boolean;
  bindInterface: string;
  port: number;
  autoImport: boolean;
  running: boolean;
}

interface PairedDevice {
  deviceId: string;
  deviceName: string;
  pairingKeyHex: string;
  pairedAt: string;
  lastExchangeAt: string | null;
  revoked: boolean;
}

interface InboxItem {
  id: string;
  deviceId: string;
  kind: string;
  payloadJson: string;
  status: 'pending' | 'accepted' | 'rejected' | 'imported';
  receivedAt: string;
  importedAt: string | null;
}

interface LanSyncSettingsPanelProps {
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const LanSyncSettingsPanel: React.FC<LanSyncSettingsPanelProps> = ({ toast }) => {
  const [config, setConfig] = useState<LanConfig>({
    listenerEnabled: false,
    bindInterface: '127.0.0.1',
    port: 48765,
    autoImport: false,
    running: false,
  });
  const [devices, setDevices] = useState<PairedDevice[]>([]);
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [loading, setLoading] = useState(false);

  const [newDeviceName, setNewDeviceName] = useState('');
  const [latestPairingCode, setLatestPairingCode] = useState<string | null>(null);

  const loadInFlightRef = React.useRef(false);

  const loadData = async () => {
    if (loadInFlightRef.current) return;
    loadInFlightRef.current = true;
    setLoading(true);
    try {
      const [cfgRes, devRes, inbRes] = await Promise.all([
        api.get<LanConfig>('/api/lan-sync/config', { timeoutMs: 15_000 }),
        api.get<PairedDevice[]>('/api/lan-sync/devices', { timeoutMs: 15_000 }),
        api.get<InboxItem[]>('/api/lan-sync/inbox', { timeoutMs: 15_000 }),
      ]);
      setConfig(cfgRes);
      setDevices(devRes);
      setInbox(inbRes);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load LAN sync state', 'error');
    } finally {
      loadInFlightRef.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const saveConfig = async (patch: Partial<LanConfig>) => {
    try {
      const updated = await api.put<LanConfig>('/api/lan-sync/config', patch, { timeoutMs: 15_000 });
      setConfig(updated);
      toast('LAN sync configuration updated', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update configuration', 'error');
    }
  };

  const handlePair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeviceName.trim()) return;
    try {
      const res = await api.post<{ deviceId: string; pairingKeyHex: string }>(
        '/api/lan-sync/devices',
        { deviceName: newDeviceName.trim() },
        { timeoutMs: 15_000 }
      );
      const pairPayload = {
        format: 'procurator-lan-pair-v1',
        deviceId: res.deviceId,
        endpoint: `http://${config.bindInterface}:${config.port}`,
        key: res.pairingKeyHex,
      };
      setLatestPairingCode(JSON.stringify(pairPayload, null, 2));
      setNewDeviceName('');
      toast('Device paired successfully', 'success');
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Pairing failed', 'error');
    }
  };

  const handleRevoke = async (deviceId: string) => {
    try {
      await api.del(`/api/lan-sync/devices/${deviceId}`, undefined, { timeoutMs: 15_000 });
      toast('Device revoked', 'success');
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to revoke device', 'error');
    }
  };

  const handleImport = async (id: string) => {
    try {
      await api.post(`/api/lan-sync/inbox/${id}/import`, {}, { timeoutMs: 25_000 });
      toast('Item imported successfully', 'success');
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Import failed', 'error');
    }
  };

  const handleDeleteInbox = async (id: string) => {
    try {
      await api.del(`/api/lan-sync/inbox/${id}`, undefined, { timeoutMs: 15_000 });
      toast('Item removed', 'success');
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to remove item', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="p-4 rounded-xl border flex flex-wrap items-center justify-between gap-4" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
        <div>
          <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
            <Smartphone size={18} style={{ color: 'var(--pr-accent)' }} /> Local Device Sync (LAN V1)
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
            Synchronize mobile daily capture records securely over local private Wi-Fi without internet or cloud storage.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold px-2.5 py-1 rounded-full" style={{ backgroundColor: config.running ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)', color: config.running ? '#22c55e' : '#ef4444' }}>
            {config.running ? 'Listener Active' : 'Listener Stopped'}
          </span>
          <button
            type="button"
            onClick={() => void saveConfig({ listenerEnabled: !config.listenerEnabled })}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            style={{
              backgroundColor: config.listenerEnabled ? 'var(--pr-error)' : 'var(--pr-accent)',
              color: config.listenerEnabled ? '#ffffff' : 'var(--pr-accent-fg)',
            }}
          >
            <Power size={13} /> {config.listenerEnabled ? 'Disable Listener' : 'Enable Listener'}
          </button>
        </div>
      </div>

      {/* Network Configuration */}
      <div className="p-4 rounded-xl border space-y-4" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
        <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>Network & Interface Bindings</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Private LAN IP / Interface</label>
            <input
              type="text"
              value={config.bindInterface}
              onChange={(e) => setConfig({ ...config, bindInterface: e.target.value })}
              onBlur={() => void saveConfig({ bindInterface: config.bindInterface })}
              className="w-full px-3 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              placeholder="e.g. 192.168.0.100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Port (1024 - 65535)</label>
            <input
              type="number"
              value={config.port}
              onChange={(e) => setConfig({ ...config, port: Number(e.target.value) })}
              onBlur={() => void saveConfig({ port: config.port })}
              className="w-full px-3 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
          </div>
        </div>
      </div>

      {/* Pairing New Device */}
      <div className="p-4 rounded-xl border space-y-4" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
        <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>Pair Mobile Device</h3>
        <form onSubmit={handlePair} className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[220px]">
            <label className="block text-xs font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Device Name / Identifier</label>
            <input
              type="text"
              value={newDeviceName}
              onChange={(e) => setNewDeviceName(e.target.value)}
              placeholder="e.g. Android Phone (Pixel 8)"
              className="w-full px-3 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
          </div>
          <button
            type="submit"
            className="px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            Generate Pairing Code
          </button>
        </form>

        {latestPairingCode && (
          <div
            className="mt-3 p-3 rounded-lg border space-y-2"
            style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
          >
            <p className="text-xs font-semibold" style={{ color: 'var(--pr-warning)' }}>
              Pairing Code Generated (Transfer securely in person):
            </p>
            <pre
              className="text-[11px] p-2 rounded border overflow-x-auto font-mono"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            >
              {latestPairingCode}
            </pre>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(latestPairingCode);
                toast('Pairing code copied to clipboard', 'success');
              }}
              className="pr-btn px-2.5 py-1 text-xs"
            >
              Copy Pairing JSON
            </button>
          </div>
        )}

        <div className="space-y-2 mt-4">
          <h4 className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>Paired Devices ({devices.length})</h4>
          {devices.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>No paired mobile devices yet.</p>
          ) : (
            <div className="divide-y rounded-lg border" style={{ borderColor: 'var(--pr-border)' }}>
              {devices.map((d) => (
                <div key={d.deviceId} className="p-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-semibold" style={{ color: 'var(--pr-heading)' }}>{d.deviceName}</p>
                    <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>ID: {d.deviceId} · Paired: {d.pairedAt.slice(0, 10)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRevoke(d.deviceId)}
                    className="px-2.5 py-1 rounded text-xs font-medium cursor-pointer"
                    style={{ backgroundColor: 'var(--pr-error)', color: '#ffffff' }}
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Inbox Review */}
      <div className="p-4 rounded-xl border space-y-4" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>Staged Capture Inbox ({inbox.length})</h3>
          <button
            type="button"
            onClick={() => void loadData()}
            className="p-1.5 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
            title="Refresh Inbox"
          >
            <RefreshCw size={14} style={{ color: 'var(--pr-text-secondary)' }} />
          </button>
        </div>

        {inbox.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>Inbox is empty. Captured records from mobile peers will appear here for review.</p>
        ) : (
          <div className="divide-y rounded-lg border" style={{ borderColor: 'var(--pr-border)' }}>
            {inbox.map((item) => {
              let payload: Record<string, unknown> = {};
              try {
                payload = JSON.parse(item.payloadJson || '{}') as Record<string, unknown>;
              } catch {
                payload = { raw: item.payloadJson };
              }
              return (
                <div key={item.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold uppercase tracking-wider text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: 'var(--pr-accent-subtle-bg)', color: 'var(--pr-link)' }}>
                        {item.kind}
                      </span>
                      <span className="font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                        {String(payload.title || 'Untitled Record')}
                      </span>
                      <span className={`text-[11px] font-medium ${item.status === 'imported' ? 'text-green-500' : 'text-amber-500'}`}>
                        {item.status}
                      </span>
                    </div>
                    <p className="text-[11px] truncate mt-1" style={{ color: 'var(--pr-text-muted)' }}>
                      {JSON.stringify(payload)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {item.status !== 'imported' && (
                      <button
                        type="button"
                        onClick={() => void handleImport(item.id)}
                        className="px-2.5 py-1 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
                      >
                        <Download size={12} /> Import
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDeleteInbox(item.id)}
                      className="p-1.5 rounded text-red-500 hover:bg-red-500/10"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

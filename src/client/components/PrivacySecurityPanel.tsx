import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { validatePinFormat, validatePinPair } from '../../shared/pinValidation';
import type {
  AppInactivityOption,
  SecurityConfig,
  SecurityStatus,
  VaultInactivityOption,
} from '../../shared/securityTypes';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';

function downloadRecoveryKeyFile(kind: 'Application' | 'Safe Notes Vault', key: string) {
  const content = [
    `PROCURATOR — ${kind.toUpperCase()} RECOVERY KEY`,
    `Generated: ${new Date().toISOString()}`,
    '',
    `Recovery Key: ${key}`,
    '',
    'WARNING: Anyone possessing this file can recover access to the protected scope.',
    'Store it offline in a safe location separate from this device, then delete temporary copies.',
  ].join('\n');
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `procurator-${kind.toLowerCase().replace(/\s+/g, '-')}-recovery-key.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const PrivacySecurityPanel: React.FC = () => {
  const {
    securityStatus,
    vaultLocked,
    applySecurityUpdate,
    refreshSecurityStatus,
    lockApp,
    lockVault,
    toast,
  } = useProcurator();

  const cfg = securityStatus?.config;

  // One-time Recovery Key display modal/banner (never stored in plaintext in app settings!)
  const [issuedRecovery, setIssuedRecovery] = useState<{
    kind: 'Application' | 'Safe Notes Vault';
    key: string;
    acknowledged: boolean;
  } | null>(null);

  // Active sub-dialog state
  const [modal, setModal] = useState<
    | null
    | 'setup-app'
    | 'change-app'
    | 'disable-app'
    | 'rotate-app-rec'
    | 'setup-vault'
    | 'change-vault'
    | 'rotate-vault-rec'
    | 'recover-vault'
    | 'reset-vault'
    | 'policy-pin'
  >(null);

  // Pending policy change requiring PIN confirmation when weakening protection
  const [pendingPolicyPatch, setPendingPolicyPatch] = useState<Partial<SecurityConfig> | null>(null);

  // Shared form fields (always cleared on close/submit; never prefilled!)
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [currentPassphrase, setCurrentPassphrase] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [useAppPinForVault, setUseAppPinForVault] = useState(true);
  const [generateRecovery, setGenerateRecovery] = useState(true);
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [destructivePhrase, setDestructivePhrase] = useState('');
  const [revealDigits, setRevealDigits] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const resetForm = () => {
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
    setCurrentPassphrase('');
    setNewPassphrase('');
    setRecoveryKeyInput('');
    setDestructivePhrase('');
    setRevealDigits(false);
    setFormError(null);
    setBusy(false);
    setPendingPolicyPatch(null);
  };

  const openModal = (next: NonNullable<typeof modal>) => {
    resetForm();
    if (next === 'setup-vault') {
      setUseAppPinForVault(Boolean(cfg?.appLockEnabled));
      setGenerateRecovery(true);
    }
    if (next === 'setup-app') {
      setGenerateRecovery(true);
    }
    setModal(next);
  };

  const closeModal = () => {
    resetForm();
    setModal(null);
  };

  const newPinCheck = useMemo(() => (newPin ? validatePinFormat(newPin) : null), [newPin]);

  const handlePolicyUpdate = async (patch: Partial<SecurityConfig>, pinForVerify?: string) => {
    try {
      const res = await api.put<{ config: SecurityConfig; status: SecurityStatus }>('/api/security/policy', {
        ...patch,
        ...(pinForVerify ? { currentPin: pinForVerify } : {}),
      });
      applySecurityUpdate(res.status);
      toast('Security policy saved', 'success');
      if (modal === 'policy-pin') closeModal();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update security policy';
      if (msg.includes('current PIN') && !pinForVerify) {
        setPendingPolicyPatch(patch);
        setCurrentPin('');
        setFormError(null);
        setModal('policy-pin');
      } else {
        setFormError(msg);
        toast(msg, 'error');
      }
    }
  };

  const handleSetupAppPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validatePinPair(newPin, confirmPin);
    if (!check.valid) {
      setFormError(check.error || 'Invalid PIN.');
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const res = await api.post<{ appToken: string; appRecoveryKey?: string; status: SecurityStatus }>(
        '/api/security/app/setup',
        { pin: newPin, confirmPin, generateAppRecoveryKey: generateRecovery }
      );
      applySecurityUpdate(res.status, { appToken: res.appToken });
      closeModal();
      if (res.appRecoveryKey) {
        setIssuedRecovery({ kind: 'Application', key: res.appRecoveryKey, acknowledged: false });
      }
      toast('Application PIN enabled', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to enable Application PIN.');
      setBusy(false);
    }
  };

  const handleChangeAppPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validatePinPair(newPin, confirmPin);
    if (!check.valid) {
      setFormError(check.error || 'Invalid new PIN.');
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const res = await api.post<{ appToken: string; status: SecurityStatus }>('/api/security/app/change-pin', {
        currentPin,
        newPin,
        confirmNewPin: confirmPin,
        vaultPassphrase: currentPassphrase || undefined,
      });
      applySecurityUpdate(res.status, { appToken: res.appToken });
      closeModal();
      toast('Application PIN updated cleanly', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to change Application PIN.');
      setBusy(false);
    }
  };

  const handleDisableAppLock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const res = await api.post<{ status: SecurityStatus }>('/api/security/app/disable', { currentPin });
      applySecurityUpdate(res.status, { appToken: null });
      closeModal();
      toast(
        cfg?.vaultEnabled
          ? 'Application lock disabled (Safe Notes remains encrypted & PIN-protected)'
          : 'Application lock disabled',
        'info'
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to disable Application Lock.');
      setBusy(false);
    }
  };

  const handleRotateAppRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const res = await api.post<{ appRecoveryKey: string; status: SecurityStatus }>(
        '/api/security/app/rotate-recovery',
        { currentPin }
      );
      applySecurityUpdate(res.status);
      closeModal();
      setIssuedRecovery({ kind: 'Application', key: res.appRecoveryKey, acknowledged: false });
      toast('New Application Recovery Key generated', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not rotate Application Recovery Key.');
      setBusy(false);
    }
  };

  const handleSetupVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!useAppPinForVault || !cfg?.appLockEnabled) {
      const check = validatePinPair(newPin, confirmPin);
      if (!check.valid) {
        setFormError(check.error || 'Invalid vault PIN.');
        return;
      }
    } else if (currentPin.length < 6) {
      setFormError('Enter your current Application PIN to initialize Safe Notes.');
      return;
    }

    setBusy(true);
    setFormError(null);
    try {
      const res = await api.post<{ vaultToken: string; vaultRecoveryKey?: string; status: SecurityStatus }>(
        '/api/security/vault/setup',
        {
          useAppPin: Boolean(useAppPinForVault && cfg?.appLockEnabled),
          pin: useAppPinForVault && cfg?.appLockEnabled ? currentPin : newPin,
          confirmPin: useAppPinForVault && cfg?.appLockEnabled ? currentPin : confirmPin,
          optionalPassphrase: newPassphrase.trim() || undefined,
          generateRecoveryKey: generateRecovery,
        }
      );
      applySecurityUpdate(res.status, { vaultToken: res.vaultToken });
      closeModal();
      if (res.vaultRecoveryKey) {
        setIssuedRecovery({ kind: 'Safe Notes Vault', key: res.vaultRecoveryKey, acknowledged: false });
      }
      toast('Encrypted Safe Notes vault initialized', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Vault setup failed.');
      setBusy(false);
    }
  };

  const handleChangeVaultPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validatePinPair(newPin, confirmPin);
    if (!check.valid) {
      setFormError(check.error || 'Invalid new vault PIN.');
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const res = await api.post<{ vaultToken: string; status: SecurityStatus }>('/api/security/vault/change-pin', {
        currentPin,
        currentPassphrase: currentPassphrase || undefined,
        newPin,
        confirmNewPin: confirmPin,
        newPassphrase: newPassphrase.trim() || undefined,
        separateFromAppPin: true,
      });
      applySecurityUpdate(res.status, { vaultToken: res.vaultToken });
      closeModal();
      toast('Vault PIN updated (existing key rewrapped atomically)', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not change vault PIN.');
      setBusy(false);
    }
  };

  const handleRotateVaultRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const res = await api.post<{ vaultRecoveryKey: string; status: SecurityStatus }>(
        '/api/security/vault/rotate-recovery',
        { currentPin, currentPassphrase: currentPassphrase || undefined }
      );
      applySecurityUpdate(res.status);
      closeModal();
      setIssuedRecovery({ kind: 'Safe Notes Vault', key: res.vaultRecoveryKey, acknowledged: false });
      toast('New Vault Recovery Key generated', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not rotate Vault Recovery Key.');
      setBusy(false);
    }
  };

  const handleRecoverVault = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validatePinPair(newPin, confirmPin);
    if (!check.valid) {
      setFormError(check.error || 'Invalid new vault PIN.');
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const res = await api.post<{ vaultToken: string; status: SecurityStatus }>('/api/security/vault/recover', {
        recoveryKey: recoveryKeyInput.trim(),
        newPin,
        confirmNewPin: confirmPin,
        newPassphrase: newPassphrase.trim() || undefined,
      });
      applySecurityUpdate(res.status, { vaultToken: res.vaultToken });
      closeModal();
      toast('Vault recovered and unlocked with your new PIN (all encrypted notes preserved)', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Vault recovery failed.');
      setBusy(false);
    }
  };

  const handleDestructiveResetVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const res = await api.post<{ status: SecurityStatus }>('/api/security/vault/reset-destructive', {
        confirmationPhrase: destructivePhrase,
      });
      applySecurityUpdate(res.status, { vaultToken: null });
      closeModal();
      toast('Safe Notes vault permanently erased and reset', 'warning');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Reset confirmation failed.');
      setBusy(false);
    }
  };

  if (!cfg) {
    return (
      <div className="pr-panel p-4 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
        Loading security settings...{' '}
        <button onClick={() => refreshSecurityStatus()} className="underline">
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* One-time Recovery Key Display (shown ONLY right after creation/rotation) */}
      {issuedRecovery && (
        <div
          className="rounded-xl border-2 p-4 space-y-3 text-xs"
          style={{
            backgroundColor: 'var(--pr-panel-alt-bg)',
            borderColor: 'var(--pr-warning)',
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--pr-heading)' }}>
              <KeyRound className="w-4 h-4" style={{ color: 'var(--pr-warning)' }} />
              Save Your {issuedRecovery.kind} Recovery Key Now (Shown Once)
            </div>
          </div>
          <p style={{ color: 'var(--pr-text-secondary)' }}>
            Procurator does <strong>not</strong> store a plaintext copy of this recovery key in settings or upload it anywhere.
            Store it offline in a password manager or printed safe location outside this device.
          </p>
          <div
            className="p-3 rounded-lg border font-mono text-xs break-all select-all"
            style={{
              backgroundColor: 'var(--pr-input-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-heading)',
            }}
          >
            {issuedRecovery.key}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(issuedRecovery.key).catch(() => {});
                toast('Recovery key copied to OS clipboard (not stored in Procurator clipboard history)', 'info');
              }}
              className="pr-btn text-xs py-1"
            >
              <Copy className="w-3.5 h-3.5" /> Copy Key
            </button>
            <button
              type="button"
              onClick={() => downloadRecoveryKeyFile(issuedRecovery.kind, issuedRecovery.key)}
              className="pr-btn text-xs py-1"
            >
              <Download className="w-3.5 h-3.5" /> Export Key File (Store Offline)
            </button>
          </div>
          <label className="flex items-center gap-2 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={issuedRecovery.acknowledged}
              onChange={(e) => setIssuedRecovery({ ...issuedRecovery, acknowledged: e.target.checked })}
            />
            <span>I have saved this recovery key securely outside this application.</span>
          </label>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={!issuedRecovery.acknowledged}
              onClick={() => setIssuedRecovery(null)}
              className="pr-btn-accent text-xs py-1 px-3"
            >
              <Check className="w-3.5 h-3.5" /> Done & Clear From Screen
            </button>
          </div>
        </div>
      )}

      {/* SECTION 1: APPLICATION LOCK */}
      <div className="pr-panel p-4 space-y-4 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
              <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Application Lock (PIN Access Control)
              </h2>
              <span
                className="text-[10px] font-mono px-2 py-0.5 rounded border"
                style={{
                  borderColor: cfg.appLockEnabled ? 'var(--pr-success)' : 'var(--pr-border)',
                  color: cfg.appLockEnabled ? 'var(--pr-success)' : 'var(--pr-text-secondary)',
                }}
              >
                {cfg.appLockEnabled ? 'ENABLED' : 'DISABLED'}
              </span>
            </div>
            <p style={{ color: 'var(--pr-text-secondary)' }}>
              Requires a 6–12 digit PIN before workspace views or API data can be accessed. Unmounts all protected modules and enforces server-side lock authorization.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {!cfg.appLockEnabled ? (
              <button onClick={() => openModal('setup-app')} className="pr-btn-accent text-xs py-1.5 px-3">
                <ShieldCheck className="w-3.5 h-3.5" /> Enable Application PIN
              </button>
            ) : (
              <>
                <button onClick={() => lockApp()} className="pr-btn-accent text-xs py-1.5 px-2.5">
                  <Lock className="w-3.5 h-3.5" /> Lock Now
                </button>
                <button onClick={() => openModal('change-app')} className="pr-btn text-xs py-1.5">
                  Change PIN
                </button>
                <button onClick={() => openModal('rotate-app-rec')} className="pr-btn text-xs py-1.5">
                  <KeyRound className="w-3.5 h-3.5" /> {cfg.appRecoveryEnabled ? 'Rotate Recovery Key' : 'Create Recovery Key'}
                </button>
                <button
                  onClick={() => openModal('disable-app')}
                  className="pr-btn text-xs py-1.5"
                  style={{ color: 'var(--pr-error)' }}
                >
                  Disable Lock
                </button>
              </>
            )}
          </div>
        </div>

        {cfg.appLockEnabled && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t" style={{ borderColor: 'var(--pr-border)' }}>
            <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
              <div>
                <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>Lock on application startup</div>
                <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>Begin locked on fresh launch or crash restart</div>
              </div>
              <input
                type="checkbox"
                checked={cfg.lockOnStartup}
                onChange={(e) => handlePolicyUpdate({ lockOnStartup: e.target.checked })}
              />
            </label>

            <div className="p-2.5 rounded-lg border space-y-1" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
              <label className="block font-medium" style={{ color: 'var(--pr-heading)' }}>
                Automatically lock after inactivity
              </label>
              <select
                value={cfg.appInactivityMinutes}
                onChange={(e) =>
                  handlePolicyUpdate({ appInactivityMinutes: Number(e.target.value) as AppInactivityOption })
                }
                className="pr-input w-full text-xs py-1"
              >
                <option value={0}>Immediately on leaving foreground</option>
                <option value={1}>1 minute</option>
                <option value={5}>5 minutes (Default)</option>
                <option value={10}>10 minutes</option>
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
                <option value={-1}>Never (Manual lock only)</option>
              </select>
            </div>

            <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
              <div>
                <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>Lock on system sleep / suspend</div>
                <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>Detects suspend gaps and locks automatically</div>
              </div>
              <input
                type="checkbox"
                checked={cfg.lockOnSleep}
                onChange={(e) => handlePolicyUpdate({ lockOnSleep: e.target.checked })}
              />
            </label>

            <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
              <div>
                <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>Lock when minimized or hidden</div>
                <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>Locks when switching away or hiding tab/window</div>
              </div>
              <input
                type="checkbox"
                checked={cfg.lockOnMinimize}
                onChange={(e) => handlePolicyUpdate({ lockOnMinimize: e.target.checked })}
              />
            </label>

            <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2 text-[11px] px-1" style={{ color: 'var(--pr-text-secondary)' }}>
              <span>
                Keyboard lock shortcut: <kbd className="pr-kbd">{cfg.lockShortcut || 'Ctrl+Alt+L'}</kbd>
              </span>
              <span>
                App Recovery Key: <strong style={{ color: cfg.appRecoveryEnabled ? 'var(--pr-success)' : 'var(--pr-warning)' }}>{cfg.appRecoveryEnabled ? 'Configured' : 'Not configured'}</strong>
              </span>
            </div>
          </div>
        )}
      </div>

      {/* SECTION 2: SAFE NOTES ENCRYPTED VAULT */}
      <div className="pr-panel p-4 space-y-4 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
              <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Safe Notes Encrypted Vault
              </h2>
              <span
                className="text-[10px] font-mono px-2 py-0.5 rounded border"
                style={{
                  borderColor: !cfg.vaultEnabled
                    ? 'var(--pr-border)'
                    : vaultLocked
                    ? 'var(--pr-accent)'
                    : 'var(--pr-success)',
                  color: !cfg.vaultEnabled
                    ? 'var(--pr-text-secondary)'
                    : vaultLocked
                    ? 'var(--pr-accent)'
                    : 'var(--pr-success)',
                }}
              >
                {!cfg.vaultEnabled ? 'NOT SET UP' : vaultLocked ? 'LOCKED' : 'UNLOCKED'}
              </span>
            </div>
            <p style={{ color: 'var(--pr-text-secondary)' }}>
              Encrypts confidential notes, folders, canvas objects, shared child notes, and attachments at rest with AES-256-GCM and a random 256-bit vault key. Always requires explicit unlock separately from the main application.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {!cfg.vaultEnabled ? (
              <button onClick={() => openModal('setup-vault')} className="pr-btn-accent text-xs py-1.5 px-3">
                <ShieldCheck className="w-3.5 h-3.5" /> Set Up Safe Notes Vault
              </button>
            ) : (
              <>
                {!vaultLocked && (
                  <button
                    onClick={() => {
                      lockVault();
                      toast('Safe Notes vault locked', 'info');
                    }}
                    className="pr-btn-accent text-xs py-1.5 px-2.5"
                  >
                    <Lock className="w-3.5 h-3.5" /> Lock Safe Notes Now
                  </button>
                )}
                <button onClick={() => openModal('change-vault')} className="pr-btn text-xs py-1.5">
                  {cfg.vaultUsesSeparatePin ? 'Change Vault PIN' : 'Set Separate Vault PIN / Passphrase'}
                </button>
                <button onClick={() => openModal('rotate-vault-rec')} className="pr-btn text-xs py-1.5">
                  <RefreshCw className="w-3.5 h-3.5" /> {cfg.vaultRecoveryEnabled ? 'Rotate Recovery Key' : 'Add Recovery Key'}
                </button>
                {cfg.vaultRecoveryEnabled && (
                  <button onClick={() => openModal('recover-vault')} className="pr-btn text-xs py-1.5">
                    <KeyRound className="w-3.5 h-3.5" /> Recover with Key
                  </button>
                )}
                <button
                  onClick={() => openModal('reset-vault')}
                  className="pr-btn text-xs py-1.5"
                  style={{ color: 'var(--pr-error)' }}
                >
                  <Trash2 className="w-3.5 h-3.5" /> Erase Vault
                </button>
              </>
            )}
          </div>
        </div>

        {cfg.vaultEnabled && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t" style={{ borderColor: 'var(--pr-border)' }}>
            <div className="p-2.5 rounded-lg border space-y-1" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
              <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>Credential Mode</div>
              <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                {cfg.vaultUsesSeparatePin
                  ? 'Separate Safe Notes PIN (independent from Application PIN)'
                  : 'Shared with Application PIN (separate unlock session required)'}
                {cfg.vaultHasPassphrase ? ' + Additional Vault Passphrase active' : ''}
              </div>
            </div>

            <div className="p-2.5 rounded-lg border space-y-1" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
              <label className="block font-medium" style={{ color: 'var(--pr-heading)' }}>
                Vault inactivity timeout
              </label>
              <select
                value={cfg.vaultInactivityMinutes}
                onChange={(e) =>
                  handlePolicyUpdate({ vaultInactivityMinutes: Number(e.target.value) as VaultInactivityOption })
                }
                className="pr-input w-full text-xs py-1"
              >
                <option value={1}>1 minute</option>
                <option value={2}>2 minutes (Default)</option>
                <option value={5}>5 minutes</option>
                <option value={10}>10 minutes</option>
                <option value={-1}>Manual lock only</option>
              </select>
            </div>

            <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
              <div>
                <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>Lock vault on leaving Safe Notes</div>
                <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>Immediately clears vault key when switching back to General Notes or another module</div>
              </div>
              <input
                type="checkbox"
                checked={cfg.vaultLockOnLeave}
                onChange={(e) => handlePolicyUpdate({ vaultLockOnLeave: e.target.checked })}
              />
            </label>

            <div className="p-2.5 rounded-lg border space-y-1" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
              <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>Mandatory Vault Safeguards</div>
              <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Always locks on Application Lock and sleep/suspend. Excluded from Universal Search, Home previews, Clipboard History, Normal Trash, and all AI/MCP queries.
              </div>
            </div>

            <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2 text-[11px] px-1" style={{ color: 'var(--pr-text-secondary)' }}>
              <span>
                Vault Recovery Key:{' '}
                <strong style={{ color: cfg.vaultRecoveryEnabled ? 'var(--pr-success)' : 'var(--pr-warning)' }}>
                  {cfg.vaultRecoveryEnabled ? 'Configured (Enables cross-device encrypted backup restore)' : 'Not configured (Forgetting PIN may cause permanent vault loss)'}
                </strong>
              </span>
              <span>Backups store Safe Notes strictly as AES-256-GCM ciphertext.</span>
            </div>
          </div>
        )}
      </div>

      {/* SECTION 3: SECURITY ARCHITECTURE & HONEST THREAT MODEL */}
      <div className="pr-panel p-4 space-y-2 text-[11px] leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
        <div className="font-semibold text-xs flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
          <ShieldAlert className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
          Security Model, Cryptography & Limitations
        </div>
        <ul className="list-disc pl-4 space-y-1">
          <li>
            <strong style={{ color: 'var(--pr-heading)' }}>Application Lock vs. Vault Encryption:</strong> Application PIN enforces server-side access control and unmounts workspace views while locked, but ordinary tasks, calendar, and non-safe notes remain stored in standard SQLite tables. Only <strong>Safe Notes</strong> records and attachments are encrypted at rest using <strong>AES-256-GCM</strong> (unique 96-bit random nonces, canonical AAD binding, random 256-bit VDEK).
          </li>
          <li>
            <strong style={{ color: 'var(--pr-heading)' }}>Offline Brute-Force Reality:</strong> PIN verification uses memory-hard <strong>scrypt</strong> (N=32768, r=8, p=1) with persisted cooldowns (5 failures → 30s up to 15 min cap). However, application cooldowns cannot prevent offline guessing against stolen disk files—use an 8–12 digit PIN, an optional Vault Passphrase, and store your 256-bit Recovery Key offline.
          </li>
          <li>
            <strong style={{ color: 'var(--pr-heading)' }}>Runtime Boundaries:</strong> Running in Procurator&apos;s local Node.js web desktop runtime provides server-enforced locking, inactivity/sleep-gap detection, and multi-tab sync; native Windows DPAPI/safeStorage and OS-level screenshot/session-lock hooks require native Electron packaging. JavaScript runtimes cannot guarantee physical RAM zeroization after lock.
          </li>
        </ul>
      </div>

      {/* INTERACTIVE SECURITY MODALS */}
      {modal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
        >
          <div
            className="w-full max-w-md rounded-xl border p-5 shadow-2xl space-y-4 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            {/* SETUP APP PIN */}
            {modal === 'setup-app' && (
              <form onSubmit={handleSetupAppPin} className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                    Set Up Application PIN
                  </h3>
                  <button
                    type="button"
                    onClick={() => setRevealDigits((v) => !v)}
                    className="pr-btn py-0.5 px-2 text-[11px]"
                  >
                    {revealDigits ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    {revealDigits ? 'Hide' : 'Show'}
                  </button>
                </div>
                <p style={{ color: 'var(--pr-text-secondary)' }}>
                  Choose a 6–12 digit numeric PIN (leading zeros are preserved). Longer PINs (8–12 digits) are recommended.
                </p>
                <input
                  type={revealDigits ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="off"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="New PIN (6–12 digits)"
                  className="pr-input w-full font-mono tracking-widest"
                />
                <input
                  type={revealDigits ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="off"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="Confirm PIN"
                  className="pr-input w-full font-mono tracking-widest"
                />
                {newPinCheck && newPinCheck.warnings.length > 0 && (
                  <div className="p-2 rounded border text-[11px] space-y-1" style={{ borderColor: 'var(--pr-warning)', color: 'var(--pr-warning)' }}>
                    {newPinCheck.warnings.map((w, i) => (
                      <div key={i}>• {w}</div>
                    ))}
                  </div>
                )}
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={generateRecovery}
                    onChange={(e) => setGenerateRecovery(e.target.checked)}
                  />
                  <span>Generate a high-entropy Application Recovery Key (recommended)</span>
                </label>
                {formError && <div style={{ color: 'var(--pr-error)' }}>{formError}</div>}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="pr-btn text-xs">Cancel</button>
                  <button type="submit" disabled={busy} className="pr-btn-accent text-xs">
                    {busy ? 'Saving...' : 'Enable Application PIN'}
                  </button>
                </div>
              </form>
            )}

            {/* CHANGE APP PIN */}
            {modal === 'change-app' && (
              <form onSubmit={handleChangeAppPin} className="space-y-3">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>Change Application PIN</h3>
                {cfg.vaultEnabled && !cfg.vaultUsesSeparatePin && (
                  <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                    Safe Notes shares your Application PIN. Changing it will atomically rewrap your encrypted vault key under the new PIN without touching your notes.
                  </p>
                )}
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={currentPin}
                  onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="Current Application PIN"
                  className="pr-input w-full font-mono"
                />
                {cfg.vaultEnabled && !cfg.vaultUsesSeparatePin && cfg.vaultHasPassphrase && (
                  <input
                    type="password"
                    autoComplete="off"
                    value={currentPassphrase}
                    onChange={(e) => setCurrentPassphrase(e.target.value)}
                    placeholder="Current Vault Passphrase (required to rewrap vault key)"
                    className="pr-input w-full"
                  />
                )}
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="New PIN (6–12 digits)"
                  className="pr-input w-full font-mono"
                />
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="Confirm New PIN"
                  className="pr-input w-full font-mono"
                />
                {newPinCheck && newPinCheck.warnings.length > 0 && (
                  <div className="p-2 rounded border text-[11px]" style={{ borderColor: 'var(--pr-warning)', color: 'var(--pr-warning)' }}>
                    {newPinCheck.warnings[0]}
                  </div>
                )}
                {formError && <div style={{ color: 'var(--pr-error)' }}>{formError}</div>}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="pr-btn text-xs">Cancel</button>
                  <button type="submit" disabled={busy} className="pr-btn-accent text-xs">
                    {busy ? 'Updating...' : 'Update PIN'}
                  </button>
                </div>
              </form>
            )}

            {/* DISABLE APP LOCK */}
            {modal === 'disable-app' && (
              <form onSubmit={handleDisableAppLock} className="space-y-3">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-error)' }}>Disable Application Lock</h3>
                <p style={{ color: 'var(--pr-text-secondary)' }}>
                  Enter your current PIN to disable the startup/inactivity Application Lock.
                  {cfg.vaultEnabled && (
                    <> Your <strong>Safe Notes vault will remain encrypted and PIN-protected</strong> using your existing PIN.</>
                  )}
                </p>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={currentPin}
                  onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="Current Application PIN"
                  className="pr-input w-full font-mono"
                />
                {formError && <div style={{ color: 'var(--pr-error)' }}>{formError}</div>}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="pr-btn text-xs">Cancel</button>
                  <button type="submit" disabled={busy} className="pr-btn text-xs" style={{ color: 'var(--pr-error)', borderColor: 'var(--pr-error)' }}>
                    {busy ? 'Disabling...' : 'Confirm Disable'}
                  </button>
                </div>
              </form>
            )}

            {/* ROTATE APP RECOVERY KEY */}
            {modal === 'rotate-app-rec' && (
              <form onSubmit={handleRotateAppRecovery} className="space-y-3">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>Generate Application Recovery Key</h3>
                <p style={{ color: 'var(--pr-text-secondary)' }}>
                  Enter your current Application PIN. Any previous Application Recovery Key will be invalidated immediately.
                </p>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={currentPin}
                  onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="Current Application PIN"
                  className="pr-input w-full font-mono"
                />
                {formError && <div style={{ color: 'var(--pr-error)' }}>{formError}</div>}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="pr-btn text-xs">Cancel</button>
                  <button type="submit" disabled={busy} className="pr-btn-accent text-xs">
                    {busy ? 'Generating...' : 'Generate Key'}
                  </button>
                </div>
              </form>
            )}

            {/* SETUP SAFE NOTES VAULT */}
            {modal === 'setup-vault' && (
              <form onSubmit={handleSetupVault} className="space-y-3">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Set Up Encrypted Safe Notes Vault
                </h3>
                <p style={{ color: 'var(--pr-text-secondary)' }}>
                  Generates a random 256-bit vault data key wrapped with memory-hard scrypt + AES-256-GCM. Unlocking Procurator will never automatically unlock Safe Notes.
                </p>

                {cfg.appLockEnabled && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setUseAppPinForVault(true)}
                      className="pr-btn flex-1 justify-center py-1.5 text-[11px]"
                      style={{
                        borderColor: useAppPinForVault ? 'var(--pr-accent)' : undefined,
                        color: useAppPinForVault ? 'var(--pr-accent)' : undefined,
                      }}
                    >
                      Use Application PIN (Default)
                    </button>
                    <button
                      type="button"
                      onClick={() => setUseAppPinForVault(false)}
                      className="pr-btn flex-1 justify-center py-1.5 text-[11px]"
                      style={{
                        borderColor: !useAppPinForVault ? 'var(--pr-accent)' : undefined,
                        color: !useAppPinForVault ? 'var(--pr-accent)' : undefined,
                      }}
                    >
                      Separate Vault PIN
                    </button>
                  </div>
                )}

                {useAppPinForVault && cfg.appLockEnabled ? (
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    value={currentPin}
                    onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                    placeholder="Verify current Application PIN"
                    className="pr-input w-full font-mono"
                  />
                ) : (
                  <>
                    <input
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                      placeholder="Safe Notes PIN (6–12 digits)"
                      className="pr-input w-full font-mono"
                    />
                    <input
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      value={confirmPin}
                      onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                      placeholder="Confirm Safe Notes PIN"
                      className="pr-input w-full font-mono"
                    />
                    {newPinCheck && newPinCheck.warnings.length > 0 && (
                      <div className="p-2 rounded border text-[11px]" style={{ borderColor: 'var(--pr-warning)', color: 'var(--pr-warning)' }}>
                        {newPinCheck.warnings[0]}
                      </div>
                    )}
                  </>
                )}

                <div className="space-y-1">
                  <label className="block text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                    Optional Vault Passphrase (recommended for stronger offline attack resistance)
                  </label>
                  <input
                    type="password"
                    autoComplete="off"
                    value={newPassphrase}
                    onChange={(e) => setNewPassphrase(e.target.value)}
                    placeholder="Optional passphrase (leave blank for PIN only)"
                    className="pr-input w-full"
                  />
                </div>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={generateRecovery}
                    onChange={(e) => setGenerateRecovery(e.target.checked)}
                  />
                  <span>Generate 256-bit Vault Recovery Key (strongly recommended)</span>
                </label>
                {!generateRecovery && (
                  <div className="p-2 rounded border text-[11px] flex items-start gap-1.5" style={{ borderColor: 'var(--pr-warning)', color: 'var(--pr-warning)' }}>
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>Without a recovery key, forgetting your PIN/passphrase will make Safe Notes permanently unrecoverable.</span>
                  </div>
                )}

                {formError && <div style={{ color: 'var(--pr-error)' }}>{formError}</div>}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="pr-btn text-xs">Cancel</button>
                  <button type="submit" disabled={busy} className="pr-btn-accent text-xs">
                    {busy ? 'Creating Vault...' : 'Create Encrypted Vault'}
                  </button>
                </div>
              </form>
            )}

            {/* CHANGE VAULT PIN */}
            {modal === 'change-vault' && (
              <form onSubmit={handleChangeVaultPin} className="space-y-3">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Change Safe Notes Vault Credentials
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                  Rewraps your existing 256-bit vault key atomically under the new separate Vault PIN (+ optional passphrase) while preserving your recovery key.
                </p>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={currentPin}
                  onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="Current Vault PIN"
                  className="pr-input w-full font-mono"
                />
                {cfg.vaultHasPassphrase && (
                  <input
                    type="password"
                    autoComplete="off"
                    value={currentPassphrase}
                    onChange={(e) => setCurrentPassphrase(e.target.value)}
                    placeholder="Current Vault Passphrase"
                    className="pr-input w-full"
                  />
                )}
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="New Vault PIN (6–12 digits)"
                  className="pr-input w-full font-mono"
                />
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="Confirm New Vault PIN"
                  className="pr-input w-full font-mono"
                />
                <input
                  type="password"
                  autoComplete="off"
                  value={newPassphrase}
                  onChange={(e) => setNewPassphrase(e.target.value)}
                  placeholder="Optional New Passphrase (blank = none)"
                  className="pr-input w-full"
                />
                {formError && <div style={{ color: 'var(--pr-error)' }}>{formError}</div>}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="pr-btn text-xs">Cancel</button>
                  <button type="submit" disabled={busy} className="pr-btn-accent text-xs">
                    {busy ? 'Rewrapping...' : 'Update Vault Credentials'}
                  </button>
                </div>
              </form>
            )}

            {/* ROTATE VAULT RECOVERY KEY */}
            {modal === 'rotate-vault-rec' && (
              <form onSubmit={handleRotateVaultRecovery} className="space-y-3">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Generate / Rotate Vault Recovery Key
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                  Verify your current Vault PIN to wrap your vault data key with a fresh 256-bit recovery key. Any prior Vault Recovery Key will stop working.
                </p>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={currentPin}
                  onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="Current Vault PIN"
                  className="pr-input w-full font-mono"
                />
                {cfg.vaultHasPassphrase && (
                  <input
                    type="password"
                    autoComplete="off"
                    value={currentPassphrase}
                    onChange={(e) => setCurrentPassphrase(e.target.value)}
                    placeholder="Current Vault Passphrase"
                    className="pr-input w-full"
                  />
                )}
                {formError && <div style={{ color: 'var(--pr-error)' }}>{formError}</div>}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="pr-btn text-xs">Cancel</button>
                  <button type="submit" disabled={busy} className="pr-btn-accent text-xs">
                    {busy ? 'Generating...' : 'Generate Vault Recovery Key'}
                  </button>
                </div>
              </form>
            )}

            {/* RECOVER VAULT WITH RECOVERY KEY */}
            {modal === 'recover-vault' && (
              <form onSubmit={handleRecoverVault} className="space-y-3">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Recover Safe Notes Vault with Recovery Key
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                  Unwraps your existing vault key using your 256-bit Vault Recovery Key and sets a new Vault PIN while preserving all encrypted notes.
                </p>
                <input
                  value={recoveryKeyInput}
                  onChange={(e) => setRecoveryKeyInput(e.target.value)}
                  placeholder="Vault Recovery Key (XXXX-XXXX-...)"
                  autoComplete="off"
                  className="pr-input w-full font-mono text-xs"
                />
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="New Vault PIN (6–12 digits)"
                  className="pr-input w-full font-mono"
                />
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="Confirm New Vault PIN"
                  className="pr-input w-full font-mono"
                />
                <input
                  type="password"
                  autoComplete="off"
                  value={newPassphrase}
                  onChange={(e) => setNewPassphrase(e.target.value)}
                  placeholder="Optional New Passphrase (blank = none)"
                  className="pr-input w-full"
                />
                {formError && <div style={{ color: 'var(--pr-error)' }}>{formError}</div>}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="pr-btn text-xs">Cancel</button>
                  <button type="submit" disabled={busy} className="pr-btn-accent text-xs">
                    {busy ? 'Recovering...' : 'Recover & Unlock Vault'}
                  </button>
                </div>
              </form>
            )}

            {/* DESTRUCTIVE RESET VAULT */}
            {modal === 'reset-vault' && (
              <form onSubmit={handleDestructiveResetVault} className="space-y-3">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-error)' }}>
                  Permanently Erase Safe Notes Vault
                </h3>
                <p style={{ color: 'var(--pr-text-secondary)' }}>
                  This permanently deletes all encrypted Safe Notes, folders, attachments, and vault keys. Ordinary notes and other Procurator modules are untouched. Previously created encrypted backups remain unchanged.
                </p>
                <div className="text-[11px]" style={{ color: 'var(--pr-heading)' }}>
                  Type <code className="font-mono font-bold">DELETE SAFE NOTES VAULT</code> to confirm:
                </div>
                <input
                  value={destructivePhrase}
                  onChange={(e) => setDestructivePhrase(e.target.value)}
                  placeholder="DELETE SAFE NOTES VAULT"
                  className="pr-input w-full font-mono"
                />
                {formError && <div style={{ color: 'var(--pr-error)' }}>{formError}</div>}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="pr-btn text-xs">Cancel</button>
                  <button
                    type="submit"
                    disabled={busy || destructivePhrase.trim() !== 'DELETE SAFE NOTES VAULT'}
                    className="pr-btn text-xs"
                    style={{ color: 'var(--pr-error)', borderColor: 'var(--pr-error)' }}
                  >
                    {busy ? 'Erasing...' : 'Permanently Erase Vault'}
                  </button>
                </div>
              </form>
            )}

            {/* POLICY WEAKENING PIN CONFIRMATION */}
            {modal === 'policy-pin' && pendingPolicyPatch && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handlePolicyUpdate(pendingPolicyPatch, currentPin);
                }}
                className="space-y-3"
              >
                <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Verify PIN to Change Security Policy
                </h3>
                <p style={{ color: 'var(--pr-text-secondary)' }}>
                  Lowering lock protection or extending inactivity timeouts requires confirming your current PIN.
                </p>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={currentPin}
                  onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="Current PIN"
                  className="pr-input w-full font-mono"
                />
                {formError && <div style={{ color: 'var(--pr-error)' }}>{formError}</div>}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="pr-btn text-xs">Cancel</button>
                  <button type="submit" disabled={busy || currentPin.length < 6} className="pr-btn-accent text-xs">
                    Verify & Save
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

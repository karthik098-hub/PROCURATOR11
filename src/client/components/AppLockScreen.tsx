import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { validatePinPair } from '../../shared/pinValidation';
import { ApiHttpError } from '../api';
import { useProcurator } from '../context/ProcuratorContext';
import { ProcuratorLogo } from './ProcuratorLogo';

export const AppLockScreen: React.FC = () => {
  const { securityStatus, lockAppearance, unlockApp, recoverAppWithKey } = useProcurator();

  const [mode, setMode] = useState<'pin' | 'recovery'>('pin');
  const [pin, setPin] = useState('');
  const [revealPin, setRevealPin] = useState(false);
  const [showKeypad, setShowKeypad] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState<number>(
    securityStatus?.appRateLimit.cooldownRemainingSec || 0
  );

  // Recovery form state
  const [recoveryKey, setRecoveryKey] = useState('');
  const [recoveryAction, setRecoveryAction] = useState<'reset-pin' | 'disable-lock'>('reset-pin');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [recoveryCooldownSec, setRecoveryCooldownSec] = useState<number>(
    securityStatus?.recoveryRateLimit.cooldownRemainingSec || 0
  );

  const pinInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setCooldownSec(securityStatus?.appRateLimit.cooldownRemainingSec || 0);
    setRecoveryCooldownSec(securityStatus?.recoveryRateLimit.cooldownRemainingSec || 0);
  }, [securityStatus]);

  useEffect(() => {
    if (cooldownSec <= 0 && recoveryCooldownSec <= 0) return;
    const iv = setInterval(() => {
      setCooldownSec((c) => Math.max(0, c - 1));
      setRecoveryCooldownSec((c) => Math.max(0, c - 1));
    }, 1000);
    return () => clearInterval(iv);
  }, [cooldownSec > 0, recoveryCooldownSec > 0]);

  useEffect(() => {
    if (mode === 'pin') {
      pinInputRef.current?.focus();
    }
  }, [mode]);

  const handlePinInputChange = (val: string) => {
    const digitsOnly = val.replace(/\D/g, '').slice(0, 12);
    setPin(digitsOnly);
    if (error) setError(null);
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || cooldownSec > 0) return;
    if (pin.length < 6) {
      setError('Enter your 6–12 digit PIN.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await unlockApp(pin);
      setPin('');
    } catch (err) {
      setPin('');
      if (err instanceof ApiHttpError && typeof err.payload?.cooldownRemainingSec === 'number') {
        setCooldownSec(err.payload.cooldownRemainingSec);
      }
      setError(err instanceof Error ? err.message : 'Incorrect PIN.');
      pinInputRef.current?.focus();
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || recoveryCooldownSec > 0) return;
    if (!recoveryKey.trim()) {
      setError('Enter your Application Recovery Key.');
      return;
    }
    if (recoveryAction === 'reset-pin') {
      const check = validatePinPair(newPin, confirmNewPin);
      if (!check.valid) {
        setError(check.error || 'Invalid new PIN.');
        return;
      }
    }
    setSubmitting(true);
    setError(null);
    try {
      await recoverAppWithKey({
        recoveryKey: recoveryKey.trim(),
        newPin: recoveryAction === 'reset-pin' ? newPin : undefined,
        confirmNewPin: recoveryAction === 'reset-pin' ? confirmNewPin : undefined,
        disableLock: recoveryAction === 'disable-lock',
      });
      setRecoveryKey('');
      setNewPin('');
      setConfirmNewPin('');
    } catch (err) {
      if (err instanceof ApiHttpError && typeof err.payload?.cooldownRemainingSec === 'number') {
        setRecoveryCooldownSec(err.payload.cooldownRemainingSec);
      }
      setError(err instanceof Error ? err.message : 'Recovery key verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const canRecoverApp = Boolean(securityStatus?.config.appRecoveryEnabled);

  return (
    <div
      className="h-screen w-screen flex flex-col items-center justify-center p-6 select-none"
      style={{ backgroundColor: 'var(--pr-app-bg)', color: 'var(--pr-text-primary)' }}
    >
      <div
        className="w-full max-w-md rounded-xl border p-7 shadow-xl space-y-6"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        {/* Minimal Brand Header (No private workspace titles, counts, or previews) */}
        <div className="flex flex-col items-center text-center space-y-2.5">
          <ProcuratorLogo variant="full" className="w-28 h-28 p-1" />
          <div>
            <h1 className="sr-only">Procurator</h1>
            <p className="text-xs flex items-center justify-center gap-1.5" style={{ color: 'var(--pr-text-secondary)' }}>
              <Lock className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
              {lockAppearance?.workspaceLabel || 'Local workspace'} is locked
            </p>
          </div>
        </div>

        {mode === 'pin' ? (
          <form onSubmit={handleUnlockSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="procurator-app-pin" className="block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Application PIN (6–12 digits)
              </label>
              <div className="relative">
                <input
                  id="procurator-app-pin"
                  ref={pinInputRef}
                  type={revealPin ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="off"
                  spellCheck={false}
                  value={pin}
                  onChange={(e) => handlePinInputChange(e.target.value)}
                  disabled={submitting || cooldownSec > 0}
                  placeholder="Enter PIN..."
                  aria-label="Application PIN"
                  className="pr-input w-full pr-10 text-center font-mono text-base tracking-[0.25em] py-2.5"
                />
                <button
                  type="button"
                  onClick={() => setRevealPin((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded opacity-70 hover:opacity-100 cursor-pointer"
                  style={{ color: 'var(--pr-text-secondary)' }}
                  title={revealPin ? 'Mask PIN' : 'Show PIN digits'}
                  aria-label={revealPin ? 'Mask PIN' : 'Show PIN digits'}
                >
                  {revealPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {showKeypad && (
              <div className="grid grid-cols-3 gap-2">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', '⌫'].map((k) => (
                  <button
                    key={k}
                    type="button"
                    disabled={submitting || cooldownSec > 0}
                    onClick={() => {
                      if (k === 'Clear') setPin('');
                      else if (k === '⌫') setPin((p) => p.slice(0, -1));
                      else if (pin.length < 12) setPin((p) => p + k);
                    }}
                    className="pr-btn justify-center py-2 text-xs font-mono"
                  >
                    {k}
                  </button>
                ))}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="p-2.5 rounded-lg border text-xs flex items-start gap-2"
                style={{
                  backgroundColor: 'var(--pr-panel-alt-bg)',
                  borderColor: 'var(--pr-error)',
                  color: 'var(--pr-error)',
                }}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {cooldownSec > 0 && (
              <div
                className="p-2.5 rounded-lg border text-xs text-center font-mono"
                style={{
                  backgroundColor: 'var(--pr-panel-alt-bg)',
                  borderColor: 'var(--pr-warning)',
                  color: 'var(--pr-warning)',
                }}
              >
                Too many failed attempts — unlock available in {cooldownSec}s
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || cooldownSec > 0 || pin.length < 6}
              className="pr-btn-accent w-full justify-center py-2.5 text-xs font-semibold"
            >
              <ShieldCheck className="w-4 h-4" />
              {submitting ? 'Verifying...' : 'Unlock Procurator'}
            </button>

            <div className="flex items-center justify-between text-[11px] pt-1" style={{ color: 'var(--pr-text-secondary)' }}>
              <button
                type="button"
                onClick={() => setShowKeypad((v) => !v)}
                className="hover:underline cursor-pointer"
                style={{ color: 'var(--pr-text-secondary)' }}
              >
                {showKeypad ? 'Hide numeric pad' : 'Show numeric pad'}
              </button>
              {canRecoverApp && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('recovery');
                    setError(null);
                  }}
                  className="hover:underline flex items-center gap-1 cursor-pointer"
                  style={{ color: 'var(--pr-link)' }}
                >
                  <KeyRound className="w-3 h-3" /> Use Recovery Key
                </button>
              )}
            </div>
          </form>
        ) : (
          <form onSubmit={handleRecoverySubmit} className="space-y-3.5 text-xs">
            <div
              className="p-2.5 rounded-lg border text-[11px] leading-relaxed"
              style={{
                backgroundColor: 'var(--pr-panel-alt-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-secondary)',
              }}
            >
              Enter your Application Recovery Key to regain workspace access. Resetting ordinary application access{' '}
              <strong style={{ color: 'var(--pr-heading)' }}>never unlocks or decrypts Safe Notes</strong>.
            </div>

            <div className="space-y-1">
              <label className="block font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Application Recovery Key
              </label>
              <input
                value={recoveryKey}
                onChange={(e) => setRecoveryKey(e.target.value)}
                placeholder="XXXX-XXXX-XXXX-..."
                autoComplete="off"
                className="pr-input w-full font-mono text-xs"
              />
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRecoveryAction('reset-pin')}
                className="pr-btn flex-1 justify-center py-1.5 text-[11px]"
                style={{
                  borderColor: recoveryAction === 'reset-pin' ? 'var(--pr-accent)' : undefined,
                  color: recoveryAction === 'reset-pin' ? 'var(--pr-accent)' : undefined,
                }}
              >
                Set New PIN
              </button>
              <button
                type="button"
                onClick={() => setRecoveryAction('disable-lock')}
                className="pr-btn flex-1 justify-center py-1.5 text-[11px]"
                style={{
                  borderColor: recoveryAction === 'disable-lock' ? 'var(--pr-accent)' : undefined,
                  color: recoveryAction === 'disable-lock' ? 'var(--pr-accent)' : undefined,
                }}
              >
                Disable App Lock
              </button>
            </div>

            {recoveryAction === 'reset-pin' && (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="New PIN (6–12 digits)"
                  className="pr-input font-mono text-xs"
                />
                <input
                  type="password"
                  inputMode="numeric"
                  value={confirmNewPin}
                  onChange={(e) => setConfirmNewPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="Confirm New PIN"
                  className="pr-input font-mono text-xs"
                />
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="p-2 rounded border text-xs"
                style={{ borderColor: 'var(--pr-error)', color: 'var(--pr-error)' }}
              >
                {error}
              </div>
            )}

            {recoveryCooldownSec > 0 && (
              <div className="text-center font-mono text-[11px]" style={{ color: 'var(--pr-warning)' }}>
                Recovery cooldown active: {recoveryCooldownSec}s remaining
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setMode('pin');
                  setError(null);
                }}
                className="pr-btn flex-1 justify-center py-2 text-xs"
              >
                Back to PIN
              </button>
              <button
                type="submit"
                disabled={submitting || recoveryCooldownSec > 0}
                className="pr-btn-accent flex-1 justify-center py-2 text-xs"
              >
                {submitting ? 'Verifying...' : 'Verify & Unlock'}
              </button>
            </div>
          </form>
        )}

        <div className="text-center text-[10px] pt-2 border-t" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}>
          Protected workspace views are unmounted while locked. Active study timers continue uninterrupted.
        </div>
      </div>
    </div>
  );
};

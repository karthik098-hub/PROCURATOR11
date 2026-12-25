import React, { useState, useEffect, useRef } from 'react';
import {
  Film,
  Sparkles,
  Image,
  Eye,
  RotateCcw,
  Upload,
  Trash2,
  Volume2,
  VolumeX,
  FastForward,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Sliders,
} from 'lucide-react';
import { api, apiAuthorizedFetch } from '../api';
import { useProcurator } from '../context/ProcuratorContext';
import { DEFAULT_PREFERENCES } from '../../shared/themes';
import type {
  AppPreferences,
  StartupPreferences,
  StartupStyle,
  StartupVideoMetadata,
  VideoScaling,
  BrandingOverlayMode,
} from '../../shared/types';
import { StartupSplashScreen } from './StartupSplashScreen';

interface StartupSettingsPanelProps {
  preferences: AppPreferences;
  updatePreferences: (patch: Partial<AppPreferences>) => Promise<void>;
}

export const StartupSettingsPanel: React.FC<StartupSettingsPanelProps> = ({
  preferences,
  updatePreferences,
}) => {
  const { confirmAction } = useProcurator();
  const startupPrefs: StartupPreferences = preferences.startup || DEFAULT_PREFERENCES.startup;

  const [metadata, setMetadata] = useState<{
    hasVideo: boolean;
    isCustom: boolean;
    filename?: string;
    format?: string;
    sizeBytes?: number;
    updatedAt?: string;
    resolution?: string;
    durationSec?: number;
  } | null>(null);

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadMetadata = async () => {
    try {
      const data = await api.get<{
        hasVideo: boolean;
        isCustom: boolean;
        filename?: string;
        format?: string;
        sizeBytes?: number;
        updatedAt?: string;
        resolution?: string;
        durationSec?: number;
      }>('/api/startup/video/metadata');
      setMetadata(data);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadMetadata();
  }, [preferences.startup?.customVideoFile]);

  const patchStartup = async (patch: Partial<StartupPreferences>) => {
    const updated: StartupPreferences = {
      ...startupPrefs,
      ...patch,
    };
    await updatePreferences({ startup: updated });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadError(null);
    setUploadSuccess(null);

    // Client-side extension validation
    const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
    if (!['.mp4', '.webm'].includes(ext)) {
      setUploadError('Invalid format. Only MP4 (H.264) and WebM (VP8/VP9) video files are supported.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    // 50 MB size limit
    if (file.size > 50 * 1024 * 1024) {
      setUploadError('File size exceeds 50 MB limit. Please select a compressed 3–5 second clip below 50 MB.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);

      // Probe duration/dimensions if browser can read
      const videoEl = document.createElement('video');
      videoEl.preload = 'metadata';
      videoEl.src = URL.createObjectURL(file);
      await new Promise<void>((resolve) => {
        videoEl.onloadedmetadata = () => {
          if (videoEl.duration) formData.append('durationSec', String(Math.round(videoEl.duration)));
          if (videoEl.videoWidth) formData.append('width', String(videoEl.videoWidth));
          if (videoEl.videoHeight) formData.append('height', String(videoEl.videoHeight));
          if (videoEl.videoWidth && videoEl.videoHeight) {
            formData.append('resolution', `${videoEl.videoWidth}x${videoEl.videoHeight}`);
          }
          URL.revokeObjectURL(videoEl.src);
          resolve();
        };
        videoEl.onerror = () => {
          URL.revokeObjectURL(videoEl.src);
          resolve();
        };
      });

      const res = await apiAuthorizedFetch('/api/startup/video/upload', {
        method: 'POST',
        body: formData,
        isFormData: true,
      });

      const result = await res.json();
      setUploadSuccess('Startup video imported successfully.');
      if (result.startup) {
        await updatePreferences({ startup: result.startup });
      }
      await loadMetadata();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveCustomVideo = async () => {
    try {
      const result = await api.del<{ startup?: StartupPreferences }>('/api/startup/video');
      if (result.startup) {
        await updatePreferences({ startup: result.startup });
      }
      await loadMetadata();
      setUploadSuccess('Custom video removed.');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to remove custom video');
    }
  };

  const handleRestoreDefaults = async () => {
    const confirmed = await confirmAction({
      title: 'Restore Startup Defaults?',
      message: 'This resets startup animation style, overlay preferences, and removes any custom video setting back to defaults.',
      confirmLabel: 'Restore Defaults',
      tone: 'warning',
    });
    if (!confirmed) return;
    setResetting(true);
    try {
      const result = await api.post<{ startup?: StartupPreferences }>('/api/startup/reset', {});
      if (result.startup) {
        await updatePreferences({ startup: result.startup });
      }
      await loadMetadata();
      setUploadSuccess('Startup preferences restored to defaults.');
    } catch {
      // ignore
    } finally {
      setResetting(false);
    }
  };

  const formatBytes = (bytes?: number) => {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="space-y-4">
      {/* Header with Title and Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--pr-border)] pb-3">
        <div>
          <h2 className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
            <Film size={16} className="text-blue-500" />
            Startup Experience
          </h2>
          <p className="text-[11px] text-[var(--pr-text-secondary)] mt-0.5">
            Configure the launch screen, custom opening video, animations, and accessibility preferences.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setPreviewOpen(true)}
            className="pr-btn text-xs flex items-center gap-1.5 bg-blue-600/10 text-blue-500 hover:bg-blue-600/20 border-blue-500/30"
            title="Preview current startup experience without restarting"
          >
            <Eye size={13} />
            Preview Startup
          </button>

          <button
            onClick={handleRestoreDefaults}
            disabled={resetting}
            className="pr-btn text-xs flex items-center gap-1.5"
            title="Restore default startup settings"
          >
            <RotateCcw size={12} className={resetting ? 'animate-spin' : ''} />
            Restore Defaults
          </button>
        </div>
      </div>

      {/* Main Options Grid */}
      <div className="pr-panel p-4 space-y-5 text-xs">
        {/* 1. Master Toggle: Startup Animation */}
        <div className="flex items-center justify-between">
          <div>
            <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
              Startup Experience
            </div>
            <div className="text-[11px] text-[var(--pr-text-secondary)]">
              Play opening animation or video on application launch. If disabled, Procurator opens as soon as the workspace is ready.
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={startupPrefs.enabled}
              onChange={(e) => patchStartup({ enabled: e.target.checked })}
              className="sr-only peer"
            />
            <div className="w-9 h-5 bg-gray-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600" />
          </label>
        </div>

        {/* 2. Startup Style Picker */}
        {startupPrefs.enabled && (
          <div className="space-y-2 pt-2 border-t border-[var(--pr-border)]">
            <label className="block font-medium" style={{ color: 'var(--pr-heading)' }}>
              Startup Style
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* Style A: Cinematic Video */}
              <button
                type="button"
                onClick={() => patchStartup({ style: 'video' })}
                className={`p-3 rounded-lg border text-left flex flex-col justify-between transition-all ${
                  startupPrefs.style === 'video'
                    ? 'border-blue-500 bg-blue-500/10 text-white'
                    : 'border-[var(--pr-border)] hover:bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)]'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <Film size={18} className={startupPrefs.style === 'video' ? 'text-blue-400' : 'text-slate-400'} />
                  {startupPrefs.style === 'video' && <CheckCircle2 size={14} className="text-blue-400" />}
                </div>
                <div>
                  <div className="font-semibold text-xs text-[var(--pr-text-primary)]">Cinematic Video</div>
                  <div className="text-[10px] text-[var(--pr-text-secondary)] mt-0.5">
                    Seamless opening MP4/WebM video playback during background workspace load.
                  </div>
                </div>
              </button>

              {/* Style B: Animated Logo */}
              <button
                type="button"
                onClick={() => patchStartup({ style: 'animated-logo' })}
                className={`p-3 rounded-lg border text-left flex flex-col justify-between transition-all ${
                  startupPrefs.style === 'animated-logo'
                    ? 'border-blue-500 bg-blue-500/10 text-white'
                    : 'border-[var(--pr-border)] hover:bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)]'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <Sparkles size={18} className={startupPrefs.style === 'animated-logo' ? 'text-blue-400' : 'text-slate-400'} />
                  {startupPrefs.style === 'animated-logo' && <CheckCircle2 size={14} className="text-blue-400" />}
                </div>
                <div>
                  <div className="font-semibold text-xs text-[var(--pr-text-primary)]">Animated Logo</div>
                  <div className="text-[10px] text-[var(--pr-text-secondary)] mt-0.5">
                    Smooth fade-in animation using official Procurator shield emblem and typography.
                  </div>
                </div>
              </button>

              {/* Style C: Static Logo */}
              <button
                type="button"
                onClick={() => patchStartup({ style: 'static-logo' })}
                className={`p-3 rounded-lg border text-left flex flex-col justify-between transition-all ${
                  startupPrefs.style === 'static-logo'
                    ? 'border-blue-500 bg-blue-500/10 text-white'
                    : 'border-[var(--pr-border)] hover:bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)]'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <Image size={18} className={startupPrefs.style === 'static-logo' ? 'text-blue-400' : 'text-slate-400'} />
                  {startupPrefs.style === 'static-logo' && <CheckCircle2 size={14} className="text-blue-400" />}
                </div>
                <div>
                  <div className="font-semibold text-xs text-[var(--pr-text-primary)]">Static Logo</div>
                  <div className="text-[10px] text-[var(--pr-text-secondary)] mt-0.5">
                    Clean, non-animated shield emblem, tagline, and minimal progress indicator.
                  </div>
                </div>
              </button>
            </div>
          </div>
        )}

        {/* 3. Startup Video Management Card (Shown when Cinematic Video style is chosen) */}
        {startupPrefs.enabled && startupPrefs.style === 'video' && (
          <div className="pt-3 border-t border-[var(--pr-border)] space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                  Startup Video File
                </div>
                <div className="text-[11px] text-[var(--pr-text-secondary)]">
                  Locally stored in permanent storage. Supported formats: MP4 (H.264) and WebM (VP8/VP9) up to 50 MB.
                </div>
              </div>

              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/mp4,video/webm"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="pr-btn text-xs flex items-center gap-1.5"
                >
                  <Upload size={13} className={uploading ? 'animate-bounce' : ''} />
                  {metadata?.hasVideo ? 'Replace Video' : 'Choose Video'}
                </button>
              </div>
            </div>

            {/* Video Metadata Card */}
            {metadata?.hasVideo ? (
              <div className="p-3 rounded-lg bg-[var(--pr-panel-alt-bg)] border border-[var(--pr-border)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-md bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 shrink-0">
                    <Film size={20} />
                  </div>
                  <div>
                    <div className="font-medium text-[12px] flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
                      <span className="truncate max-w-[200px] sm:max-w-xs">{metadata.filename || 'Startup Video'}</span>
                      <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-blue-500/20 text-blue-300 uppercase">
                        {metadata.format || 'mp4'}
                      </span>
                      {metadata.isCustom ? (
                        <span className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-500/20 text-emerald-300">
                          Custom
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 text-[10px] rounded bg-slate-500/20 text-slate-300">
                          Default Intro
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--pr-text-secondary)] flex items-center gap-3 mt-0.5 font-mono">
                      <span>Size: {formatBytes(metadata.sizeBytes)}</span>
                      {metadata.resolution && <span>Res: {metadata.resolution}</span>}
                      {metadata.durationSec && <span>Duration: ~{metadata.durationSec}s</span>}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {metadata.isCustom && (
                    <button
                      type="button"
                      onClick={handleRemoveCustomVideo}
                      className="pr-btn text-xs text-rose-400 hover:text-rose-300 flex items-center gap-1"
                      title="Remove custom video and revert to default"
                    >
                      <Trash2 size={13} />
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-lg border border-dashed border-[var(--pr-border)] text-center text-slate-400 text-xs py-4">
                No custom or default startup video detected. The application will use the Animated Logo fallback.
              </div>
            )}

            {/* Upload notifications */}
            {uploadError && (
              <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 flex items-start gap-2 text-xs">
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                <span>{uploadError}</span>
              </div>
            )}
            {uploadSuccess && (
              <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 flex items-start gap-2 text-xs">
                <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
                <span>{uploadSuccess}</span>
              </div>
            )}
          </div>
        )}

        {/* 4. Playback, Accessibility & Visual Settings */}
        {startupPrefs.enabled && (
          <div className="pt-3 border-t border-[var(--pr-border)] grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Audio Toggle */}
            <div className="flex items-center justify-between">
              <div>
                <label className="font-medium flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                  {startupPrefs.audioEnabled ? <Volume2 size={14} className="text-blue-400" /> : <VolumeX size={14} />}
                  Startup Audio
                </label>
                <div className="text-[11px] text-[var(--pr-text-secondary)]">
                  Muted by default for quiet workspace launches.
                </div>
              </div>
              <input
                type="checkbox"
                checked={startupPrefs.audioEnabled}
                onChange={(e) => patchStartup({ audioEnabled: e.target.checked })}
              />
            </div>

            {/* Skip Button Toggle */}
            <div className="flex items-center justify-between">
              <div>
                <label className="font-medium flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                  <FastForward size={14} />
                  Skip Functionality
                </label>
                <div className="text-[11px] text-[var(--pr-text-secondary)]">
                  Display Skip button and enable Escape / Space key shortcut.
                </div>
              </div>
              <input
                type="checkbox"
                checked={startupPrefs.skipEnabled}
                onChange={(e) => patchStartup({ skipEnabled: e.target.checked })}
              />
            </div>

            {/* Reduced Motion Toggle */}
            <div className="flex items-center justify-between">
              <div>
                <label className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                  Respect Reduced Motion
                </label>
                <div className="text-[11px] text-[var(--pr-text-secondary)]">
                  Automatically switch to static logo if system reduced motion is active.
                </div>
              </div>
              <input
                type="checkbox"
                checked={startupPrefs.respectReducedMotion}
                onChange={(e) => patchStartup({ respectReducedMotion: e.target.checked })}
              />
            </div>

            {/* Show Version Toggle */}
            <div className="flex items-center justify-between">
              <div>
                <label className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                  Display Version
                </label>
                <div className="text-[11px] text-[var(--pr-text-secondary)]">
                  Show version tag in the bottom corner of the splash screen.
                </div>
              </div>
              <input
                type="checkbox"
                checked={startupPrefs.showVersion}
                onChange={(e) => patchStartup({ showVersion: e.target.checked })}
              />
            </div>

            {/* Video Scaling (if video mode) */}
            {startupPrefs.style === 'video' && (
              <div>
                <label className="block mb-1 font-medium" style={{ color: 'var(--pr-heading)' }}>
                  Video Scaling
                </label>
                <select
                  value={startupPrefs.videoScaling}
                  onChange={(e) => patchStartup({ videoScaling: e.target.value as VideoScaling })}
                  className="pr-input w-full"
                >
                  <option value="fit">Fit (Contain original 16:9 ratio)</option>
                  <option value="fill">Fill (Cover viewport)</option>
                </select>
              </div>
            )}

            {/* Branding Overlay Mode */}
            <div>
              <label className="block mb-1 font-medium" style={{ color: 'var(--pr-heading)' }}>
                Branding Overlay
              </label>
              <select
                value={startupPrefs.brandingOverlay}
                onChange={(e) => patchStartup({ brandingOverlay: e.target.value as BrandingOverlayMode })}
                className="pr-input w-full"
              >
                <option value="auto">Automatic (Cinematic video without text)</option>
                <option value="show">Always Show (Logo, name, tagline over video)</option>
                <option value="hide">Hide (Never overlay branding text)</option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* In-App Live Preview Modal */}
      {previewOpen && (
        <StartupSplashScreen
          isAppReady={true}
          statusMessage="Preview Mode (No database reload)"
          preferences={startupPrefs}
          onFinished={() => setPreviewOpen(false)}
          isPreview={true}
          onClosePreview={() => setPreviewOpen(false)}
        />
      )}
    </div>
  );
};

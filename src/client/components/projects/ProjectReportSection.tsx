import React, { useCallback, useEffect, useState } from 'react';
import { Archive, Camera, Download, FileText, Trash2 } from 'lucide-react';
import {
  type ProjectReportSectionRecord,
  type ProjectReportSnapshot,
} from '../../../shared/projectTypes';
import type { ProjectRecord } from '../../../shared/types';
import { api, downloadPostAuthorizedFile } from '../../api';
import { MarkdownDescriptionEditor, MarkdownDescriptionView } from '../planning/MarkdownDescriptionEditor';

interface ProjectReportSectionProps {
  project: ProjectRecord;
  reportSections: ProjectReportSectionRecord[];
  snapshots: ProjectReportSnapshot[];
  onRefresh: () => Promise<void>;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const REPORT_SECTION_CHECKBOXES: Array<{ key: string; label: string }> = [
  { key: 'overview', label: 'Overview & Problem' },
  { key: 'objectives', label: 'Objectives & Criteria' },
  { key: 'milestones', label: 'Milestones & Time' },
  { key: 'hardware', label: 'Hardware' },
  { key: 'software', label: 'Software' },
  { key: 'aiml', label: 'AI / ML Model' },
  { key: 'simulation', label: 'Simulation' },
  { key: 'experiments', label: 'Experiments / Runs' },
  { key: 'tests', label: 'Verification Tests' },
  { key: 'journal', label: 'Engineering Diary' },
  { key: 'resources', label: 'Tools & BOM' },
  { key: 'finance', label: 'Budget & Spend' },
  { key: 'files', label: 'Files & Links' },
  { key: 'narrative', label: 'Closing Narrative' },
];

export const ProjectReportSection: React.FC<ProjectReportSectionProps> = ({
  project,
  reportSections,
  snapshots,
  onRefresh,
  toast,
}) => {
  const [mode, setMode] = useState<'concise' | 'detailed' | 'archival'>('detailed');
  const [included, setIncluded] = useState<string[]>(REPORT_SECTION_CHECKBOXES.map((s) => s.key));
  const [reportMarkdown, setReportMarkdown] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [viewRaw, setViewRaw] = useState(false);

  // Editable closing narrative (strictly separate from live generated metrics!)
  const existingConclusion = reportSections.find((s) => s.sectionKey === 'conclusion');
  const [conclusionMd, setConclusionMd] = useState(existingConclusion?.narrativeMarkdown || '');
  const [savingNarrative, setSavingNarrative] = useState(false);

  // Snapshot state
  const [snapTitle, setSnapTitle] = useState('');
  const [activeSnapshot, setActiveSnapshot] = useState<ProjectReportSnapshot | null>(null);
  const [includeArchiveFiles, setIncludeArchiveFiles] = useState(true);
  const [exporting, setExporting] = useState(false);

  const loadPreview = useCallback(async () => {
    setLoadingPreview(true);
    try {
      const qs = new URLSearchParams({
        mode,
        sections: included.join(','),
      });
      const res = await api.get<{ markdown: string }>(`/api/projects/${project.id}/report?${qs.toString()}`);
      setReportMarkdown(res.markdown);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to assemble report', 'error');
    } finally {
      setLoadingPreview(false);
    }
  }, [project.id, mode, included, toast]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview, project.updatedAt]);

  useEffect(() => {
    const found = reportSections.find((s) => s.sectionKey === 'conclusion');
    setConclusionMd(found?.narrativeMarkdown || '');
  }, [project.id, reportSections]);

  const saveNarrative = async () => {
    setSavingNarrative(true);
    try {
      await api.put(`/api/projects/${project.id}/report-sections/conclusion`, {
        title: 'Closing Narrative & Lessons Learned',
        narrativeMarkdown: conclusionMd,
        included: true,
        sortOrder: 99,
      });
      await onRefresh();
      await loadPreview();
      toast('Report narrative saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save narrative', 'error');
    } finally {
      setSavingNarrative(false);
    }
  };

  const saveSnapshot = async () => {
    try {
      await api.post(`/api/projects/${project.id}/report/snapshots`, {
        title: snapTitle.trim() || undefined,
        mode,
        includedSections: included,
      });
      setSnapTitle('');
      await onRefresh();
      toast('Dated report snapshot saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save snapshot', 'error');
    }
  };

  const handleExportFormat = async (format: 'md' | 'docx' | 'pdf' | 'zip') => {
    setExporting(true);
    const slug =
      project.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'project';
    try {
      if (format === 'md' || format === 'docx') {
        await downloadPostAuthorizedFile(
          `/api/projects/${project.id}/report/export`,
          { format, mode, includedSections: included },
          `${slug}-report.${format}`
        );
        toast(`Exported ${format.toUpperCase()} report`, 'success');
        return;
      }

      if (format === 'zip') {
        await downloadPostAuthorizedFile(
          `/api/projects/${project.id}/archive/export`,
          { mode, includedSections: included, includeAllFiles: includeArchiveFiles },
          `${slug}-archive.zip`
        );
        toast('Exported Portable Project Archive ZIP', 'success');
        return;
      }

      // Offline PDF via Electron printToPDF or isolated HTML print fallback
      const mdText = activeSnapshot ? activeSnapshot.markdownContent : reportMarkdown;
      const escapeHtml = (s: string) =>
        s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const printableHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(
        project.title
      )}</title><style>body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:860px;margin:32px auto;color:#0f172a;line-height:1.55;font-size:12px;}h1{font-size:22px;border-bottom:2px solid #cbd5e1;padding-bottom:6px;}h2{font-size:16px;margin-top:22px;color:#1e293b;}h3{font-size:13px;margin-top:14px;}pre,code{background:#f1f5f9;padding:2px 4px;border-radius:4px;font-family:ui-monospace,monospace;}blockquote{border-left:3px solid #94a3b8;padding-left:10px;color:#475569;}pre{white-space:pre-wrap;padding:12px;}</style></head><body><pre style="background:transparent;padding:0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">${escapeHtml(
        mdText
      )}</pre></body></html>`;

      const desktopApi = (
        window as unknown as {
          procuratorDesktop?: {
            isDesktop?: boolean;
            exportPdf?: (opts: Record<string, unknown>) => Promise<string>;
          };
        }
      ).procuratorDesktop;

      if (desktopApi?.isDesktop && typeof desktopApi.exportPdf === 'function') {
        const base64 = await desktopApi.exportPdf({
          html: printableHtml,
          printBackground: true,
          marginsType: 'default',
          showPageNumbers: true,
        });
        const bin = atob(base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${slug}-report.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('Exported PDF report', 'success');
      } else {
        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.width = '1px';
        iframe.style.height = '1px';
        iframe.style.opacity = '0';
        document.body.appendChild(iframe);
        const idoc = iframe.contentDocument;
        if (idoc) {
          idoc.open();
          idoc.write(printableHtml);
          idoc.close();
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        }
        setTimeout(() => iframe.remove(), 3500);
        toast('Opened print dialog for PDF export', 'info');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Export failed', 'error');
    } finally {
      setExporting(false);
    }
  };

  const toggleSection = (key: string) => {
    setIncluded((prev) => (prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]));
  };

  return (
    <div className="space-y-5">
      {/* Assembly Controls & Exports */}
      <div
        className="p-4 rounded-xl border space-y-3"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
              <FileText size={15} style={{ color: 'var(--pr-accent)' }} /> Living Engineering Report & Permanent Archive
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
              Assembled deterministically offline from real records. Missing sections appear honestly as Not recorded.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as typeof mode)}
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            >
              <option value="concise">Concise Summary</option>
              <option value="detailed">Detailed Engineering Report</option>
              <option value="archival">Full Archival Report (All Logs + Prompts)</option>
            </select>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportFormat('md')}
              className="px-2.5 py-1.5 rounded-lg text-xs border inline-flex items-center gap-1"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
            >
              <Download size={12} /> .MD
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportFormat('docx')}
              className="px-2.5 py-1.5 rounded-lg text-xs border inline-flex items-center gap-1"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
            >
              <Download size={12} /> .DOCX
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportFormat('pdf')}
              className="px-2.5 py-1.5 rounded-lg text-xs border inline-flex items-center gap-1"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
            >
              <Download size={12} /> .PDF
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportFormat('zip')}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              <Archive size={12} /> Export Archive ZIP
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          {REPORT_SECTION_CHECKBOXES.map((s) => (
            <label key={s.key} className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--pr-text-secondary)' }}>
              <input
                type="checkbox"
                checked={included.includes(s.key)}
                onChange={() => toggleSection(s.key)}
              />
              {s.label}
            </label>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t text-xs" style={{ borderColor: 'var(--pr-divider)' }}>
          <label className="flex items-center gap-2 cursor-pointer" style={{ color: 'var(--pr-text-secondary)' }}>
            <input
              type="checkbox"
              checked={includeArchiveFiles}
              onChange={(e) => setIncludeArchiveFiles(e.target.checked)}
            />
            Bundle all attached non-vault project files inside Portable Archive ZIP
          </label>
          <button
            type="button"
            onClick={() => setViewRaw((v) => !v)}
            className="underline text-xs"
            style={{ color: 'var(--pr-accent)' }}
          >
            {viewRaw ? 'Rendered Preview' : 'View Raw Markdown'}
          </button>
        </div>
      </div>

      {/* Editable Closing Narrative (Independent of live records) */}
      <div
        className="p-4 rounded-xl border space-y-2.5"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--pr-heading)' }}>
              Report Narrative & Lessons Learned (Custom Editable Section)
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
              Stored separately from factual measurements and tables so your conclusions never corrupt raw records.
            </p>
          </div>
          <button
            type="button"
            disabled={savingNarrative}
            onClick={() => void saveNarrative()}
            className="px-3 py-1 rounded-lg text-xs font-semibold"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            {savingNarrative ? 'Saving...' : 'Save Narrative'}
          </button>
        </div>
        <MarkdownDescriptionEditor
          value={conclusionMd}
          onChange={setConclusionMd}
          minRows={4}
          placeholder="Write executive reflection, design trade-offs, lessons learned, or future recommendations..."
        />
      </div>

      {/* Dated Report Snapshots */}
      <div
        className="p-4 rounded-xl border space-y-3"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--pr-heading)' }}>
            Dated Report Snapshots ({snapshots.length})
          </h3>
          <div className="flex gap-2">
            <input
              type="text"
              value={snapTitle}
              onChange={(e) => setSnapTitle(e.target.value)}
              placeholder="Snapshot label (e.g. Pre-Defense Draft)"
              className="px-2.5 py-1 rounded-lg text-xs border w-56"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <button
              type="button"
              onClick={() => void saveSnapshot()}
              className="px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
            >
              <Camera size={12} /> Save Snapshot
            </button>
          </div>
        </div>

        {snapshots.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {activeSnapshot && (
              <button
                type="button"
                onClick={() => setActiveSnapshot(null)}
                className="px-2.5 py-1 rounded-md text-xs font-semibold border"
                style={{ borderColor: 'var(--pr-accent)', color: 'var(--pr-accent)' }}
              >
                Back to Live Report
              </button>
            )}
            {snapshots.map((sn) => (
              <div
                key={sn.id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs"
                style={{
                  borderColor: activeSnapshot?.id === sn.id ? 'var(--pr-accent)' : 'var(--pr-border)',
                  backgroundColor: activeSnapshot?.id === sn.id ? 'var(--pr-panel-alt-bg)' : 'transparent',
                }}
              >
                <button type="button" onClick={() => setActiveSnapshot(sn)} style={{ color: 'var(--pr-heading)' }}>
                  {sn.title} ({sn.createdAt.slice(0, 10)})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void api.del(`/api/projects/${project.id}/report/snapshots/${sn.id}`).then(() => {
                      if (activeSnapshot?.id === sn.id) setActiveSnapshot(null);
                      void onRefresh();
                    });
                  }}
                  style={{ color: 'var(--pr-error)' }}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live / Snapshot Document Surface */}
      <div
        className="p-6 rounded-xl border"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        {loadingPreview ? (
          <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
            Assembling living report…
          </p>
        ) : viewRaw ? (
          <pre
            className="text-xs font-mono whitespace-pre-wrap overflow-x-auto leading-relaxed"
            style={{ color: 'var(--pr-text-primary)' }}
          >
            {activeSnapshot ? activeSnapshot.markdownContent : reportMarkdown}
          </pre>
        ) : (
          <MarkdownDescriptionView markdown={activeSnapshot ? activeSnapshot.markdownContent : reportMarkdown} />
        )}
      </div>
    </div>
  );
};

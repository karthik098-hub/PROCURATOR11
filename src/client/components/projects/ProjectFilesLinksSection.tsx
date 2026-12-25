import React, { useState } from 'react';
import { ExternalLink, FolderPlus, Link2, Plus, Trash2 } from 'lucide-react';
import { isSafeHttpUrl, todayLocalDate } from '../../../shared/domainLogic';
import { ENGINEERING_FOLDER_PRESETS } from '../../../shared/projectTypes';
import type { ProjectRecord } from '../../../shared/types';
import { api } from '../../api';
import { EntityLinksBar } from '../EntityLinksBar';
import { ManagedFileManager } from '../ManagedFileManager';

interface ProjectFilesLinksSectionProps {
  project: ProjectRecord;
  onRefresh: () => Promise<void>;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ProjectFilesLinksSection: React.FC<ProjectFilesLinksSectionProps> = ({
  project,
  onRefresh,
  toast,
}) => {
  const ENGINEERING_CATEGORIES = [
    'Documents',
    'Design',
    'Code',
    'Datasets',
    'Simulation',
    'Test Results',
    'Photos',
    'Receipts',
    'Releases',
    'Reports',
  ];
  const [fileCategory, setFileCategory] = useState('Documents');
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkType, setLinkType] = useState('Documentation');
  const [linkDesc, setLinkDesc] = useState('');
  const [linkAccessed, setLinkAccessed] = useState(todayLocalDate());
  const [creatingPresets, setCreatingPresets] = useState(false);

  const createRecommendedFolders = async () => {
    setCreatingPresets(true);
    try {
      await api.post(`/api/projects/${project.id}/folders/presets`, {
        presets: ENGINEERING_FOLDER_PRESETS,
      });
      toast('Engineering folder presets ready', 'success');
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to create folder presets', 'error');
    } finally {
      setCreatingPresets(false);
    }
  };

  const addLink = async () => {
    if (!linkTitle.trim() || !isSafeHttpUrl(linkUrl)) {
      toast('Enter a title and valid http:// or https:// URL.', 'error');
      return;
    }
    try {
      const nextLinks = [
        {
          id: `lnk-${Date.now()}`,
          title: linkTitle.trim(),
          url: linkUrl.trim(),
          linkType,
          description: linkDesc.trim(),
          accessedAt: linkAccessed || todayLocalDate(),
        },
        ...(project.importantLinks || []),
      ];
      await api.put(`/api/projects/${project.id}`, { importantLinks: nextLinks });
      setLinkTitle('');
      setLinkUrl('');
      setLinkDesc('');
      await onRefresh();
      toast('External reference added', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to add link', 'error');
    }
  };

  const deleteLink = async (id: string) => {
    const nextLinks = (project.importantLinks || []).filter((l) => l.id !== id);
    await api.put(`/api/projects/${project.id}`, { importantLinks: nextLinks });
    await onRefresh();
  };

  return (
    <div className="space-y-5">
      <div
        className="p-4 rounded-xl border space-y-3"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
              Project Files, CAD, Schematics, Plots & Photos
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
              Managed offline inside Procurator storage without duplicating bytes. Safe Notes remain strictly isolated.
            </p>
          </div>
          <button
            type="button"
            disabled={creatingPresets}
            onClick={() => void createRecommendedFolders()}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
          >
            <FolderPlus size={13} /> {creatingPresets ? 'Creating...' : 'Create Engineering Folders'}
          </button>
        </div>

        <div className="flex flex-wrap gap-1">
          {ENGINEERING_CATEGORIES.map((cat) => {
            const active = fileCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setFileCategory(cat)}
                className="px-2.5 py-1 rounded-md text-xs font-medium border transition"
                style={{
                  backgroundColor: active ? 'var(--pr-accent-subtle-bg)' : 'transparent',
                  borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
                  color: active ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
                }}
              >
                {cat}
              </button>
            );
          })}
        </div>

        <ManagedFileManager
          ownerType="project"
          ownerId={project.id}
          category={fileCategory}
        />
      </div>

      {/* External References & Linked Workspace Entities */}
      <div
        className="p-4 rounded-xl border space-y-3"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <h3 className="text-sm font-bold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
          <Link2 size={14} style={{ color: 'var(--pr-accent)' }} /> External References & Documentation Links
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-6 gap-2">
          <input
            type="text"
            value={linkTitle}
            onChange={(e) => setLinkTitle(e.target.value)}
            placeholder="Title (e.g. STM32H7 Reference Manual)"
            className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="url"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="https://..."
            className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <select
            value={linkType}
            onChange={(e) => setLinkType(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          >
            <option value="Documentation">Documentation</option>
            <option value="Datasheet">Datasheet</option>
            <option value="Repository">Repository</option>
            <option value="Paper / Article">Paper / Article</option>
            <option value="Dataset">Dataset</option>
            <option value="Vendor">Vendor / BOM</option>
          </select>
          <input
            type="date"
            value={linkAccessed}
            onChange={(e) => setLinkAccessed(e.target.value)}
            title="Date Accessed"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="text"
            value={linkDesc}
            onChange={(e) => setLinkDesc(e.target.value)}
            placeholder="Short description / why referenced..."
            className="md:col-span-5 px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <button
            type="button"
            onClick={() => void addLink()}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            <Plus size={12} /> Add Link
          </button>
        </div>

        {(project.importantLinks || []).length > 0 && (
          <div className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
            {project.importantLinks.map((lnk) => (
              <div key={lnk.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      {lnk.title}
                    </span>
                    <span className="text-[11px]" style={{ color: 'var(--pr-accent)' }}>
                      {lnk.linkType}
                    </span>
                    {lnk.accessedAt && (
                      <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
                        Accessed {lnk.accessedAt}
                      </span>
                    )}
                  </div>
                  {lnk.description && (
                    <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                      {lnk.description}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isSafeHttpUrl(lnk.url) && (
                    <a
                      href={lnk.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2 py-1 rounded border text-[11px] inline-flex items-center gap-1"
                      style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-accent)' }}
                    >
                      Open <ExternalLink size={11} />
                    </a>
                  )}
                  <button type="button" onClick={() => void deleteLink(lnk.id)} style={{ color: 'var(--pr-error)' }}>
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="pt-2 border-t" style={{ borderColor: 'var(--pr-divider)' }}>
          <EntityLinksBar entityType="project" entityId={project.id} label={`Linked Items for ${project.title}`} />
        </div>
      </div>
    </div>
  );
};

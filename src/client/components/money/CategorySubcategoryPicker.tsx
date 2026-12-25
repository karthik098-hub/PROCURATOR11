import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, FolderTree, Plus, Search, X } from 'lucide-react';
import type { CategoryRecord } from '../../../shared/types';
import { api } from '../../api';

interface CategorySubcategoryPickerProps {
  scope: 'expense' | 'income';
  categories: CategoryRecord[];
  selectedCategoryId: string | null;
  selectedCategoryName: string;
  selectedSubcategoryId: string | null;
  selectedSubcategoryName: string;
  onChange: (next: {
    categoryId: string | null;
    categoryName: string;
    subcategoryId: string | null;
    subcategoryName: string;
  }) => void;
  onCategoryCreated?: () => Promise<void> | void;
  onToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
  compact?: boolean;
}

export const CategorySubcategoryPicker: React.FC<CategorySubcategoryPickerProps> = ({
  scope,
  categories,
  selectedCategoryId,
  selectedCategoryName,
  selectedSubcategoryId,
  selectedSubcategoryName,
  onChange,
  onCategoryCreated,
  onToast,
  compact = false,
}) => {
  const [catOpen, setCatOpen] = useState(false);
  const [catQuery, setCatQuery] = useState('');
  const [creatingCat, setCreatingCat] = useState(false);
  const [subOpen, setSubOpen] = useState(false);
  const [subQuery, setSubQuery] = useState('');
  const [creatingSub, setCreatingSub] = useState(false);
  const pickerRootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!catOpen && !subOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (pickerRootRef.current && !pickerRootRef.current.contains(event.target as Node)) {
        setCatOpen(false);
        setSubOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [catOpen, subOpen]);

  const activeTopLevel = useMemo(
    () =>
      categories
        .filter((c) => c.scope === scope && !c.parentId && !c.archived)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [categories, scope]
  );

  const resolvedParent = useMemo(() => {
    if (selectedCategoryId) {
      const byId = activeTopLevel.find((c) => c.id === selectedCategoryId);
      if (byId) return byId;
    }
    const lower = selectedCategoryName.trim().toLowerCase();
    return activeTopLevel.find((c) => c.name.toLowerCase() === lower) || null;
  }, [activeTopLevel, selectedCategoryId, selectedCategoryName]);

  const subcategoriesForParent = useMemo(() => {
    if (!resolvedParent) return [];
    return categories
      .filter((c) => c.scope === scope && c.parentId === resolvedParent.id && !c.archived)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }, [categories, scope, resolvedParent]);

  const filteredTop = useMemo(() => {
    const q = catQuery.trim().toLowerCase();
    if (!q) return activeTopLevel;
    return activeTopLevel.filter((c) => c.name.toLowerCase().includes(q));
  }, [activeTopLevel, catQuery]);

  const filteredSubs = useMemo(() => {
    const q = subQuery.trim().toLowerCase();
    if (!q) return subcategoriesForParent;
    return subcategoriesForParent.filter((c) => c.name.toLowerCase().includes(q));
  }, [subcategoriesForParent, subQuery]);

  const handleSelectParent = (cat: CategoryRecord) => {
    const changed = cat.id !== resolvedParent?.id;
    onChange({
      categoryId: cat.id,
      categoryName: cat.name,
      subcategoryId: changed ? null : selectedSubcategoryId,
      subcategoryName: changed ? '' : selectedSubcategoryName,
    });
    setCatOpen(false);
    setCatQuery('');
  };

  const handleSelectSub = (sub: CategoryRecord | null) => {
    onChange({
      categoryId: resolvedParent?.id || selectedCategoryId,
      categoryName: resolvedParent?.name || selectedCategoryName,
      subcategoryId: sub ? sub.id : null,
      subcategoryName: sub ? sub.name : '',
    });
    setSubOpen(false);
    setSubQuery('');
  };

  const handleInlineCreateParent = async () => {
    const name = catQuery.trim();
    if (!name || creatingCat) return;
    setCreatingCat(true);
    try {
      const created = await api.post<CategoryRecord>('/api/categories', {
        scope,
        name,
        parentId: null,
      });
      await onCategoryCreated?.();
      onChange({
        categoryId: created.id,
        categoryName: created.name,
        subcategoryId: null,
        subcategoryName: '',
      });
      setCatOpen(false);
      setCatQuery('');
      onToast?.(`Created ${scope} category "${created.name}"`, 'success');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Failed to create category', 'error');
    } finally {
      setCreatingCat(false);
    }
  };

  const handleInlineCreateSub = async () => {
    const name = subQuery.trim();
    if (!name || !resolvedParent || creatingSub) return;
    setCreatingSub(true);
    try {
      const created = await api.post<CategoryRecord>('/api/categories', {
        scope,
        name,
        parentId: resolvedParent.id,
      });
      await onCategoryCreated?.();
      onChange({
        categoryId: resolvedParent.id,
        categoryName: resolvedParent.name,
        subcategoryId: created.id,
        subcategoryName: created.name,
      });
      setSubOpen(false);
      setSubQuery('');
      onToast?.(`Added subcategory "${created.name}" under ${resolvedParent.name}`, 'success');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Failed to create subcategory', 'error');
    } finally {
      setCreatingSub(false);
    }
  };

  const exactCatExists = activeTopLevel.some((c) => c.name.toLowerCase() === catQuery.trim().toLowerCase());
  const exactSubExists = subcategoriesForParent.some((c) => c.name.toLowerCase() === subQuery.trim().toLowerCase());

  return (
    <div ref={pickerRootRef} className={`grid ${compact ? 'grid-cols-1 gap-2' : 'grid-cols-1 sm:grid-cols-2 gap-3'}`}>
      {/* Parent Category Picker */}
      <div className="relative">
        <label className="text-xs font-medium text-[var(--pr-text-secondary)] block mb-1">
          Category
        </label>
        <button
          type="button"
          onClick={() => {
            setCatOpen((v) => !v);
            setSubOpen(false);
          }}
          className="pr-input pr-no-enter-submit w-full flex items-center justify-between gap-2 text-left text-sm cursor-pointer"
          aria-expanded={catOpen}
        >
          <span className="truncate flex items-center gap-2">
            {resolvedParent?.color && (
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: resolvedParent.color }}
              />
            )}
            <span className="text-[var(--pr-text-primary)]">{resolvedParent?.name || selectedCategoryName || 'Select category'}</span>
          </span>
          <ChevronDown size={14} className="shrink-0 text-[var(--pr-text-secondary)]" />
        </button>

        {catOpen && (
          <div
            data-picker-dropdown="category"
            className="absolute left-0 right-0 mt-1 z-40 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-dropdown-bg)] text-[var(--pr-text-primary)] shadow-2xl p-1.5"
            style={{ backgroundColor: 'var(--pr-dropdown-bg)', color: 'var(--pr-text-primary)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative mb-1.5">
              <Search size={13} className="absolute left-2.5 top-2.5 text-[var(--pr-text-secondary)]" />
              <input
                type="text"
                autoFocus
                value={catQuery}
                onChange={(e) => setCatQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setCatOpen(false);
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (filteredTop.length > 0) {
                      handleSelectParent(filteredTop[0]);
                    } else if (catQuery.trim()) {
                      void handleInlineCreateParent();
                    }
                  }
                }}
                placeholder="Search or create category..."
                className="pr-input pr-no-enter-submit w-full pl-8 pr-7 py-1.5 text-xs"
              />
              {catQuery && (
                <button
                  type="button"
                  onClick={() => setCatQuery('')}
                  className="absolute right-2 top-2 text-[var(--pr-text-secondary)] hover:text-[var(--pr-text-primary)] cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <div className="max-h-48 overflow-y-auto space-y-0.5">
              {filteredTop.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => handleSelectParent(cat)}
                  className={`w-full text-left px-2.5 py-1.5 rounded text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    resolvedParent?.id === cat.id
                      ? 'bg-[var(--pr-accent-selected-bg)] text-[var(--pr-heading)] font-semibold'
                      : 'hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-primary)]'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    {cat.color && (
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: cat.color }}
                      />
                    )}
                    <span className="truncate">{cat.name}</span>
                  </span>
                  {(cat.subcategoryCount || 0) > 0 && (
                    <span className="text-[10px] text-[var(--pr-text-secondary)] shrink-0">
                      {cat.subcategoryCount} sub
                    </span>
                  )}
                </button>
              ))}
              {filteredTop.length === 0 && !catQuery.trim() && (
                <div className="px-2.5 py-2 text-xs text-[var(--pr-text-secondary)]">No categories available</div>
              )}
            </div>
            {catQuery.trim() && !exactCatExists && (
              <button
                type="button"
                disabled={creatingCat}
                onClick={() => void handleInlineCreateParent()}
                className="mt-1 w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium text-[var(--pr-link)] hover:bg-[var(--pr-accent-subtle-bg)] border-t border-[var(--pr-border)] cursor-pointer"
              >
                <Plus size={12} />
                {creatingCat ? 'Creating...' : `Add "${catQuery.trim()}"`}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Subcategory Picker */}
      <div className="relative">
        <label className="text-xs font-medium text-[var(--pr-text-secondary)] block mb-1">
          Subcategory <span className="text-[var(--pr-text-muted)] font-normal">(optional)</span>
        </label>
        <button
          type="button"
          disabled={!resolvedParent}
          onClick={() => {
            setSubOpen((v) => !v);
            setCatOpen(false);
          }}
          className="pr-input pr-no-enter-submit w-full flex items-center justify-between gap-2 text-left text-sm disabled:opacity-50 cursor-pointer"
          aria-expanded={subOpen}
        >
          <span className="truncate flex items-center gap-1.5">
            <FolderTree size={13} className="shrink-0 text-[var(--pr-text-secondary)]" />
            <span className={selectedSubcategoryName ? 'text-[var(--pr-text-primary)] font-medium' : 'text-[var(--pr-text-secondary)]'}>
              {selectedSubcategoryName || 'No subcategory'}
            </span>
          </span>
          <ChevronDown size={14} className="shrink-0 text-[var(--pr-text-secondary)]" />
        </button>

        {subOpen && resolvedParent && (
          <div
            data-picker-dropdown="subcategory"
            className="absolute left-0 right-0 mt-1 z-40 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-dropdown-bg)] text-[var(--pr-text-primary)] shadow-2xl p-1.5"
            style={{ backgroundColor: 'var(--pr-dropdown-bg)', color: 'var(--pr-text-primary)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative mb-1.5">
              <Search size={13} className="absolute left-2.5 top-2.5 text-[var(--pr-text-secondary)]" />
              <input
                type="text"
                autoFocus
                value={subQuery}
                onChange={(e) => setSubQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setSubOpen(false);
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (filteredSubs.length > 0) {
                      handleSelectSub(filteredSubs[0]);
                    } else if (subQuery.trim()) {
                      void handleInlineCreateSub();
                    }
                  }
                }}
                placeholder={`Subcategory under ${resolvedParent.name}...`}
                className="pr-input pr-no-enter-submit w-full pl-8 pr-7 py-1.5 text-xs"
              />
              {subQuery && (
                <button
                  type="button"
                  onClick={() => setSubQuery('')}
                  className="absolute right-2 top-2 text-[var(--pr-text-secondary)] hover:text-[var(--pr-text-primary)] cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <div className="max-h-48 overflow-y-auto space-y-0.5">
              <button
                type="button"
                onClick={() => handleSelectSub(null)}
                className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition-colors cursor-pointer ${
                  !selectedSubcategoryName
                    ? 'bg-[var(--pr-accent-selected-bg)] text-[var(--pr-heading)] font-semibold'
                    : 'hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-secondary)]'
                }`}
              >
                No subcategory
              </button>
              {filteredSubs.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  data-subcategory-option={sub.id}
                  onClick={() => handleSelectSub(sub)}
                  className={`w-full text-left px-2.5 py-1.5 rounded text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    selectedSubcategoryId === sub.id ||
                    selectedSubcategoryName.toLowerCase() === sub.name.toLowerCase()
                      ? 'bg-[var(--pr-accent-selected-bg)] text-[var(--pr-heading)] font-semibold'
                      : 'hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-primary)]'
                  }`}
                >
                  <span className="truncate">{sub.name}</span>
                </button>
              ))}
            </div>
            {subQuery.trim() && !exactSubExists && (
              <button
                type="button"
                disabled={creatingSub}
                onClick={() => void handleInlineCreateSub()}
                className="mt-1 w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium text-[var(--pr-link)] hover:bg-[var(--pr-accent-subtle-bg)] border-t border-[var(--pr-border)] cursor-pointer"
              >
                <Plus size={12} />
                {creatingSub ? 'Creating...' : `Add "${subQuery.trim()}" under ${resolvedParent.name}`}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

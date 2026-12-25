import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Edit3,
  Flame,
  Link2,
  Package,
  Plus,
  Receipt,
  RotateCcw,
  Trash2,
  Undo2,
  Wrench,
} from 'lucide-react';
import { formatCurrency, isSafeHttpUrl, rupeesToPaise, todayLocalDate } from '../../../shared/domainLogic';
import type { ProjectFinanceSummary, ProjectResourceLink } from '../../../shared/projectTypes';
import type {
  InventoryAllocationSummary,
  InventoryItem,
  InventoryProjectAllocation,
  InventoryToolbox,
  MoneyAccount,
  ProjectRecord,
} from '../../../shared/types';
import { api } from '../../api';
import { ProjectComponentAllocationModal } from './ProjectComponentAllocationModal';

interface ProjectResourcesExpensesSectionProps {
  project: ProjectRecord;
  projects: ProjectRecord[];
  resources: ProjectResourceLink[];
  allocations: InventoryProjectAllocation[];
  allocationSummary?: InventoryAllocationSummary;
  finance: ProjectFinanceSummary;
  inventory: InventoryItem[];
  toolboxes: InventoryToolbox[];
  accounts: MoneyAccount[];
  onRefresh: () => Promise<void>;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type AllocModalState =
  | { kind: 'edit'; alloc: InventoryProjectAllocation }
  | { kind: 'return'; alloc: InventoryProjectAllocation }
  | { kind: 'transfer'; alloc: InventoryProjectAllocation }
  | { kind: 'consume'; alloc: InventoryProjectAllocation }
  | { kind: 'reverse_consume'; alloc: InventoryProjectAllocation }
  | null;

export const ProjectResourcesExpensesSection: React.FC<ProjectResourcesExpensesSectionProps> = ({
  project,
  projects,
  resources,
  allocations,
  allocationSummary,
  finance,
  inventory,
  toolboxes,
  accounts,
  onRefresh,
  toast,
}) => {
  const [domainFilter, setDomainFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [showClosedAllocations, setShowClosedAllocations] = useState(false);
  const [allocPickerOpen, setAllocPickerOpen] = useState(false);

  // Allocation lifecycle modal state
  const [modalState, setModalState] = useState<AllocModalState>(null);
  const [modalQty, setModalQty] = useState('');
  const [modalToolboxId, setModalToolboxId] = useState<string>('__original__');
  const [modalTargetProjectId, setModalTargetProjectId] = useState('');
  const [modalDecreaseAction, setModalDecreaseAction] = useState<'return' | 'transfer' | 'consume'>('return');
  const [modalRestoreTo, setModalRestoreTo] = useState<'project' | 'storage'>('project');
  const [modalNotes, setModalNotes] = useState('');
  const [modalBusy, setModalBusy] = useState(false);

  // Legacy unquantified link review modal
  const [legacyReviewLink, setLegacyReviewLink] = useState<ProjectResourceLink | null>(null);
  const [legacyQty, setLegacyQty] = useState('1');

  // Reference / BOM link form (informational only — never mutates stock!)
  const [resDomain, setResDomain] = useState<'hardware' | 'software' | 'simulation' | 'general'>('hardware');
  const [resType, setResType] = useState<ProjectResourceLink['resourceType']>('component');
  const [resName, setResName] = useState('');
  const [resInvId, setResInvId] = useState('');
  const [resQty, setResQty] = useState('1');
  const [resUnit, setResUnit] = useState('pcs');
  const [resStatus, setResStatus] = useState<ProjectResourceLink['allocationStatus']>('planned');
  const [resUnitCostRs, setResUnitCostRs] = useState('');
  const [resUrl, setResUrl] = useState('');
  const [resNotes, setResNotes] = useState('');

  // Budget edit
  const [budgetRs, setBudgetRs] = useState(
    project.estimatedBudgetPaise ? String((project.estimatedBudgetPaise / 100).toFixed(2)) : ''
  );

  // New Money Manager Linked Expense
  const [expDesc, setExpDesc] = useState('');
  const [expAmountRs, setExpAmountRs] = useState('');
  const [expDate, setExpDate] = useState(todayLocalDate());
  const [expCategory, setExpCategory] = useState('Components & Tools');
  const [expAccountId, setExpAccountId] = useState('');
  const [expReimbursable, setExpReimbursable] = useState(false);

  const otherProjects = useMemo(
    () => projects.filter((p) => p.id !== project.id && !p.deletedAt),
    [projects, project.id]
  );

  const visibleAllocations = useMemo(
    () =>
      allocations.filter((a) =>
        showClosedAllocations
          ? true
          : (a.status === 'active' || a.status === 'archived_project') && a.activeQuantity > 0
      ),
    [allocations, showClosedAllocations]
  );

  const unquantifiedLegacyLinks = useMemo(
    () => resources.filter((r) => Boolean(r.inventoryItemId) && !r.stockCommitted),
    [resources]
  );

  const filteredResources = useMemo(
    () =>
      resources.filter((r) => {
        if (domainFilter !== 'all' && r.domain !== domainFilter) return false;
        if (typeFilter !== 'all' && r.resourceType !== typeFilter) return false;
        return true;
      }),
    [resources, domainFilter, typeFilter]
  );

  const openAllocModal = (state: AllocModalState) => {
    setModalState(state);
    setModalNotes('');
    setModalToolboxId('__original__');
    setModalDecreaseAction('return');
    setModalRestoreTo('project');
    setModalTargetProjectId(otherProjects[0]?.id || '');
    if (!state) return;
    if (state.kind === 'reverse_consume') {
      setModalQty(String(state.alloc.consumedQuantity));
    } else {
      setModalQty(String(state.alloc.activeQuantity));
    }
  };

  const submitAllocModal = async () => {
    if (!modalState) return;
    const qty = Number(modalQty);
    if (!Number.isFinite(qty) || (modalState.kind === 'edit' ? qty < 0 : qty <= 0)) {
      toast('Enter a valid quantity.', 'error');
      return;
    }
    const targetToolboxId =
      modalToolboxId === '__original__'
        ? undefined
        : modalToolboxId === '__unassigned__'
          ? null
          : modalToolboxId;

    setModalBusy(true);
    try {
      if (modalState.kind === 'edit') {
        await api.patch(`/api/inventory/allocations/${modalState.alloc.id}`, {
          newQuantity: qty,
          decreaseAction: modalDecreaseAction,
          targetToolboxId,
          targetProjectId: modalDecreaseAction === 'transfer' ? modalTargetProjectId : undefined,
          notes: modalNotes.trim(),
        });
        toast('Updated component allocation', 'success');
      } else if (modalState.kind === 'return') {
        await api.post(`/api/inventory/allocations/${modalState.alloc.id}/return`, {
          quantity: qty,
          targetToolboxId,
          notes: modalNotes.trim(),
        });
        toast('Returned stock to Tools & Components', 'success');
      } else if (modalState.kind === 'transfer') {
        if (!modalTargetProjectId) {
          toast('Choose a destination project.', 'error');
          setModalBusy(false);
          return;
        }
        await api.post(`/api/inventory/allocations/${modalState.alloc.id}/transfer`, {
          targetProjectId: modalTargetProjectId,
          quantity: qty,
          notes: modalNotes.trim(),
        });
        toast('Transferred stock directly to destination project', 'success');
      } else if (modalState.kind === 'consume') {
        await api.post(`/api/inventory/allocations/${modalState.alloc.id}/consume`, {
          quantity: qty,
          notes: modalNotes.trim(),
        });
        toast('Marked units as consumed / disposed', 'info');
      } else if (modalState.kind === 'reverse_consume') {
        await api.post(`/api/inventory/allocations/${modalState.alloc.id}/reverse-consume`, {
          quantity: qty,
          restoreTo: modalRestoreTo,
          targetToolboxId: modalRestoreTo === 'storage' ? targetToolboxId : undefined,
          notes: modalNotes.trim(),
        });
        toast('Reversed consumption entry', 'success');
      }
      setModalState(null);
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Allocation update failed', 'error');
    } finally {
      setModalBusy(false);
    }
  };

  const handleLegacyDecision = async (link: ProjectResourceLink, action: 'allocate' | 'keep_reference') => {
    try {
      await api.post(`/api/projects/${project.id}/resources/${link.id}/confirm-legacy`, {
        action,
        quantity: action === 'allocate' ? Math.max(0.01, Number(legacyQty) || link.requiredQty || 1) : undefined,
      });
      setLegacyReviewLink(null);
      await onRefresh();
      toast(
        action === 'allocate'
          ? 'Allocated stock from inventory for legacy link'
          : 'Kept link as informational reference (stock untouched)',
        'success'
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Action failed', 'error');
    }
  };

  const addReferenceLink = async () => {
    const linkedInv = inventory.find((i) => i.id === resInvId);
    const effectiveName = resName.trim() || linkedInv?.name || '';
    if (!effectiveName) {
      toast('Specify resource name or select an item.', 'error');
      return;
    }
    if (resUrl.trim() && !isSafeHttpUrl(resUrl.trim())) {
      toast('URL must use http:// or https://.', 'error');
      return;
    }
    try {
      await api.post(`/api/projects/${project.id}/resources`, {
        domain: resDomain,
        resourceType: resType,
        name: effectiveName,
        inventoryItemId: resInvId || null,
        requiredQty: Math.max(0.01, Number(resQty) || 1),
        unit: resUnit.trim() || 'pcs',
        allocationStatus: resStatus,
        estimatedUnitCostPaise: resUnitCostRs.trim()
          ? rupeesToPaise(resUnitCostRs)
          : linkedInv?.unitPricePaise || 0,
        url: resUrl.trim(),
        notes: resNotes.trim(),
      });
      setResName('');
      setResInvId('');
      setResQty('1');
      setResUnitCostRs('');
      setResUrl('');
      setResNotes('');
      await onRefresh();
      toast('Reference link added (inventory stock untouched)', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to add reference', 'error');
    }
  };

  const saveBudget = async () => {
    try {
      const paise = budgetRs.trim() ? rupeesToPaise(budgetRs) : 0;
      await api.put(`/api/projects/${project.id}`, { estimatedBudgetPaise: Math.max(0, paise) });
      await onRefresh();
      toast('Project estimated budget saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save budget', 'error');
    }
  };

  const recordLinkedExpense = async () => {
    if (!expDesc.trim()) {
      toast('Expense description is required.', 'error');
      return;
    }
    const paise = rupeesToPaise(expAmountRs);
    if (paise <= 0) {
      toast('Enter a valid positive amount.', 'error');
      return;
    }
    try {
      await api.post('/api/money/transactions', {
        txType: 'expense',
        date: expDate,
        title: expDesc.trim(),
        description: expDesc.trim(),
        category: expCategory,
        amountPaise: paise,
        currency: 'INR',
        accountId: expAccountId || (accounts[0]?.id ?? null),
        projectId: project.id,
        reimbursable: expReimbursable,
      });
      setExpDesc('');
      setExpAmountRs('');
      setExpReimbursable(false);
      await onRefresh();
      toast('Recorded expense directly in Money Manager', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to record expense', 'error');
    }
  };

  const summary = allocationSummary || {
    activeRowCount: allocations.filter((a) => (a.status === 'active' || a.status === 'archived_project') && a.activeQuantity > 0).length,
    totalActiveUnits: allocations.reduce((s, a) => s + a.activeQuantity, 0),
    totalReturnedUnits: allocations.reduce((s, a) => s + a.returnedQuantity, 0),
    totalConsumedUnits: allocations.reduce((s, a) => s + a.consumedQuantity, 0),
    totalEstimatedValuePaise: 0,
    unquantifiedLegacyCount: unquantifiedLegacyLinks.length,
  };

  const statusTone = (status: InventoryProjectAllocation['status']) => {
    if (status === 'active') return 'var(--pr-accent)';
    if (status === 'archived_project') return 'var(--pr-warning)';
    if (status === 'consumed') return 'var(--pr-error)';
    return 'var(--pr-text-muted)';
  };

  return (
    <div className="space-y-5">
      {/* 1. Real Stock Allocations (Single Source of Truth) */}
      <div
        className="space-y-4 rounded-xl border p-4"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
              <Package size={15} style={{ color: 'var(--pr-accent)' }} />
              Allocated Components (Inventory Accountability)
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
              Deducts exact quantities from Tools &amp; Components storage lots. Returning, transferring, or consuming updates stock atomically. Never creates Money Manager expenses.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
              <input
                type="checkbox"
                checked={showClosedAllocations}
                onChange={(e) => setShowClosedAllocations(e.target.checked)}
              />
              Show closed history
            </label>
            <button
              type="button"
              onClick={() => setAllocPickerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              <Plus size={13} /> Add Component
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--pr-divider)' }}>
            <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>Active in Project</div>
            <div className="font-mono-tabular text-base font-bold" style={{ color: 'var(--pr-heading)' }}>
              {summary.totalActiveUnits} units
            </div>
          </div>
          <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--pr-divider)' }}>
            <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>Returned to Storage</div>
            <div className="font-mono-tabular text-base font-bold" style={{ color: 'var(--pr-success)' }}>
              {summary.totalReturnedUnits} units
            </div>
          </div>
          <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--pr-divider)' }}>
            <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>Consumed / Lost</div>
            <div className="font-mono-tabular text-base font-bold" style={{ color: 'var(--pr-text-secondary)' }}>
              {summary.totalConsumedUnits} units
            </div>
          </div>
          <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--pr-divider)' }}>
            <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>Allocated Est. Value</div>
            <div className="font-mono-tabular text-base font-bold" style={{ color: 'var(--pr-accent)' }}>
              {formatCurrency(summary.totalEstimatedValuePaise)}
            </div>
          </div>
        </div>

        {unquantifiedLegacyLinks.length > 0 && (
          <div
            className="rounded-lg border px-3 py-2 text-xs"
            style={{ borderColor: 'var(--pr-warning)', backgroundColor: 'var(--pr-panel-alt-bg)', color: 'var(--pr-text-primary)' }}
          >
            <strong>{unquantifiedLegacyLinks.length} unquantified reference link{unquantifiedLegacyLinks.length === 1 ? '' : 's'}</strong> found from before quantity tracking. Stock was NOT auto-deducted. Review each row in the reference table below to either allocate stock or keep as reference.
          </div>
        )}

        {visibleAllocations.length === 0 ? (
          <div
            className="rounded-lg border border-dashed px-4 py-6 text-center text-xs"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}
          >
            No {showClosedAllocations ? '' : 'active '}inventory components assigned yet. Click <strong>+ Add Component</strong> to pull exact quantities from your toolboxes.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}>
                  <th className="py-2 pr-3">Component</th>
                  <th className="py-2 pr-3">Origin Storage</th>
                  <th className="py-2 pr-3">Active / Total</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Date &amp; Cost</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                {visibleAllocations.map((a) => {
                  const isActive = (a.status === 'active' || a.status === 'archived_project') && a.activeQuantity > 0;
                  const unit = a.itemUnit || 'pcs';
                  return (
                    <tr key={a.id}>
                      <td className="py-2 pr-3">
                        <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                          {a.parentGroupName ? `${a.parentGroupName} — ${a.itemName || 'Component'}` : a.itemName || 'Component'}
                        </div>
                        {a.itemModelType && a.itemModelType !== a.itemName && (
                          <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                            {a.itemModelType}
                          </div>
                        )}
                        {a.notes && (
                          <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                            {a.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        {a.toolboxPathSnapshot || 'Unassigned Storage'}
                        {a.binLabelSnapshot ? ` / ${a.binLabelSnapshot}` : ''}
                      </td>
                      <td className="py-2 pr-3 font-mono-tabular">
                        <strong style={{ color: 'var(--pr-heading)' }}>{a.activeQuantity}</strong>
                        <span style={{ color: 'var(--pr-text-muted)' }}> / {a.quantity} {unit}</span>
                        {(a.returnedQuantity > 0 || a.consumedQuantity > 0) && (
                          <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                            {a.returnedQuantity > 0 ? `Ret: ${a.returnedQuantity} ` : ''}
                            {a.consumedQuantity > 0 ? `Cons: ${a.consumedQuantity}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className="font-mono text-[10px] font-semibold uppercase"
                          style={{ color: statusTone(a.status) }}
                        >
                          {a.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                        <div>{a.allocatedAt.slice(0, 10)}</div>
                        <div>
                          {a.unitCostPaise ? formatCurrency(Math.round(a.activeQuantity * a.unitCostPaise), a.currency) : 'Cost n/a'}
                        </div>
                      </td>
                      <td className="py-2 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1">
                          {isActive && (
                            <>
                              <button
                                type="button"
                                onClick={() => openAllocModal({ kind: 'edit', alloc: a })}
                                className="inline-flex items-center gap-1 rounded border px-1.5 py-1 text-[10px] hover:bg-[var(--pr-button-hover)]"
                                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                                title="Edit quantity (delta only)"
                              >
                                <Edit3 size={10} /> Edit Qty
                              </button>
                              <button
                                type="button"
                                onClick={() => openAllocModal({ kind: 'return', alloc: a })}
                                className="inline-flex items-center gap-1 rounded border px-1.5 py-1 text-[10px] hover:bg-[var(--pr-button-hover)]"
                                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-success)' }}
                                title="Return partial or all units to storage"
                              >
                                <RotateCcw size={10} /> Return
                              </button>
                              <button
                                type="button"
                                onClick={() => openAllocModal({ kind: 'transfer', alloc: a })}
                                className="inline-flex items-center gap-1 rounded border px-1.5 py-1 text-[10px] hover:bg-[var(--pr-button-hover)]"
                                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-accent)' }}
                                title="Transfer directly to another project"
                              >
                                <ArrowLeftRight size={10} /> Transfer
                              </button>
                              <button
                                type="button"
                                onClick={() => openAllocModal({ kind: 'consume', alloc: a })}
                                className="inline-flex items-center gap-1 rounded border px-1.5 py-1 text-[10px] hover:bg-[var(--pr-button-hover)]"
                                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-error)' }}
                                title="Mark permanently consumed / lost / disposed"
                              >
                                <Flame size={10} /> Consume
                              </button>
                            </>
                          )}
                          {a.consumedQuantity > 0 && (
                            <button
                              type="button"
                              onClick={() => openAllocModal({ kind: 'reverse_consume', alloc: a })}
                              className="inline-flex items-center gap-1 rounded border px-1.5 py-1 text-[10px] hover:bg-[var(--pr-button-hover)]"
                              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-warning)' }}
                              title="Reverse consumed units"
                            >
                              <Undo2 size={10} /> Undo Consume
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 2. Separate Informational Reference Register (BOM / Tools / Datasets — leaves stock untouched!) */}
      <div
        className="space-y-3 rounded-xl border p-4"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
              <Wrench size={15} style={{ color: 'var(--pr-accent)' }} /> Link as Reference (BOM, Tools &amp; Datasets)
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
              Informational references for planning, datasheets, software tools &amp; models. Does not decrement inventory stock.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={domainFilter}
              onChange={(e) => setDomainFilter(e.target.value)}
              className="rounded-md border px-2 py-1 text-xs"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            >
              <option value="all">All Domains</option>
              <option value="hardware">Hardware</option>
              <option value="software">Software</option>
              <option value="simulation">Simulation</option>
              <option value="general">General</option>
            </select>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="rounded-md border px-2 py-1 text-xs"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            >
              <option value="all">All Types</option>
              <option value="component">Component</option>
              <option value="tool">Physical Tool</option>
              <option value="software_tool">Software / Package</option>
              <option value="dataset">Dataset</option>
              <option value="model">Pretrained Model</option>
              <option value="service">Service / Fab</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
          <select
            value={resDomain}
            onChange={(e) => setResDomain(e.target.value as typeof resDomain)}
            className="rounded-lg border px-2.5 py-1.5 text-xs"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          >
            <option value="hardware">Hardware</option>
            <option value="software">Software</option>
            <option value="simulation">Simulation</option>
            <option value="general">General</option>
          </select>
          <select
            value={resType}
            onChange={(e) => setResType(e.target.value as typeof resType)}
            className="rounded-lg border px-2.5 py-1.5 text-xs"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          >
            <option value="component">Component</option>
            <option value="tool">Physical Tool</option>
            <option value="software_tool">Software / IDE</option>
            <option value="dataset">Dataset</option>
            <option value="model">Model</option>
            <option value="service">Cloud / Fab Service</option>
          </select>
          <select
            value={resInvId}
            onChange={(e) => {
              const id = e.target.value;
              setResInvId(id);
              const found = inventory.find((x) => x.id === id);
              if (found && !resName.trim()) setResName(found.name);
            }}
            className="rounded-lg border px-2.5 py-1.5 text-xs md:col-span-2"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          >
            <option value="">Reference Inventory Item (optional)…</option>
            {inventory
              .filter((i) => i.itemMode !== 'multiple')
              .map((i) => {
                const label = i.parentGroupName ? `${i.parentGroupName} — ${i.name}` : i.name;
                return (
                  <option key={i.id} value={i.id}>
                    {label} ({i.availableQuantity ?? i.quantity} {i.unit} avail)
                  </option>
                );
              })}
          </select>
          <input
            type="text"
            value={resName}
            onChange={(e) => setResName(e.target.value)}
            placeholder="Reference Name *"
            className="rounded-lg border px-2.5 py-1.5 text-xs md:col-span-2"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="number"
            min={0.01}
            step="any"
            value={resQty}
            onChange={(e) => setResQty(e.target.value)}
            placeholder="Planned Qty"
            className="rounded-lg border px-2.5 py-1.5 font-mono-tabular text-xs"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="text"
            value={resUnit}
            onChange={(e) => setResUnit(e.target.value)}
            placeholder="Unit (pcs, GB)"
            className="rounded-lg border px-2.5 py-1.5 text-xs"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <select
            value={resStatus}
            onChange={(e) => setResStatus(e.target.value as typeof resStatus)}
            className="rounded-lg border px-2.5 py-1.5 text-xs"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          >
            <option value="planned">Status: Planned</option>
            <option value="purchased">Status: Purchased</option>
            <option value="borrowed">Status: Borrowed</option>
            <option value="reusable">Status: Reference</option>
          </select>
          <input
            type="number"
            step="0.01"
            value={resUnitCostRs}
            onChange={(e) => setResUnitCostRs(e.target.value)}
            placeholder="Est Unit Cost (INR)"
            className="rounded-lg border px-2.5 py-1.5 font-mono-tabular text-xs"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="text"
            value={resNotes}
            onChange={(e) => setResNotes(e.target.value)}
            placeholder="Spec / Package / Notes"
            className="rounded-lg border px-2.5 py-1.5 text-xs"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <button
            type="button"
            onClick={() => void addReferenceLink()}
            className="inline-flex items-center justify-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold hover:bg-[var(--pr-button-hover)]"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
          >
            <Link2 size={12} /> Link as Reference
          </button>
        </div>

        {filteredResources.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}>
                  <th className="py-2 pr-3">Item</th>
                  <th className="py-2 pr-3">Domain · Type</th>
                  <th className="py-2 pr-3">Planned Qty</th>
                  <th className="py-2 pr-3">Est Cost</th>
                  <th className="py-2 pr-3">Link Type</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                {filteredResources.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 pr-3 font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      {r.name}
                      {r.notes && (
                        <div className="text-[11px] font-normal" style={{ color: 'var(--pr-text-muted)' }}>
                          {r.notes}
                        </div>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      {r.domain} · {r.resourceType}
                    </td>
                    <td className="py-2 pr-3 font-mono-tabular">
                      {r.requiredQty} {r.unit}
                    </td>
                    <td className="py-2 pr-3 font-mono-tabular">
                      {formatCurrency(Math.round(r.requiredQty * r.estimatedUnitCostPaise))}
                    </td>
                    <td className="py-2 pr-3">
                      <span className="font-mono text-[10px] uppercase">{r.stockCommitted ? 'Allocated (Legacy)' : 'Reference only'}</span>
                    </td>
                    <td className="space-x-2 py-2 text-right">
                      {r.inventoryItemId && !r.stockCommitted && (
                        <button
                          type="button"
                          onClick={() => {
                            setLegacyReviewLink(r);
                            setLegacyQty(String(r.requiredQty || 1));
                          }}
                          className="inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px]"
                          style={{ borderColor: 'var(--pr-warning)', color: 'var(--pr-warning)' }}
                        >
                          <Package size={10} /> Review Legacy
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          void api.del(`/api/projects/${project.id}/resources/${r.id}`).then(onRefresh);
                        }}
                        style={{ color: 'var(--pr-error)' }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 3. Budget vs Actual Expenses */}
      <div
        className="space-y-4 rounded-xl border p-4"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
              <Receipt size={15} style={{ color: 'var(--pr-accent)' }} /> Budget &amp; Linked Money Manager Expenses
            </h3>
            <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
              Actual expenses come straight from `financial_transactions` so Money Manager &amp; Project totals never diverge or double-count.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              step="0.01"
              value={budgetRs}
              onChange={(e) => setBudgetRs(e.target.value)}
              placeholder="Est Budget (INR)"
              className="w-36 rounded-lg border px-2.5 py-1.5 font-mono-tabular text-xs"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <button
              type="button"
              onClick={() => void saveBudget()}
              className="rounded-lg border px-3 py-1.5 text-xs font-semibold"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
            >
              Set Budget
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-lg border p-3" style={{ borderColor: 'var(--pr-divider)' }}>
            <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>Estimated Budget</div>
            <div className="font-mono-tabular text-base font-bold" style={{ color: 'var(--pr-heading)' }}>
              {formatCurrency(finance.estimatedBudgetPaise)}
            </div>
          </div>
          <div className="rounded-lg border p-3" style={{ borderColor: 'var(--pr-divider)' }}>
            <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>Planned Unpurchased BOM</div>
            <div className="font-mono-tabular text-base font-bold" style={{ color: 'var(--pr-heading)' }}>
              {formatCurrency(finance.plannedBomPaise)}
            </div>
          </div>
          <div className="rounded-lg border p-3" style={{ borderColor: 'var(--pr-divider)' }}>
            <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>Actual Net Spent</div>
            <div className="font-mono-tabular text-base font-bold" style={{ color: 'var(--pr-heading)' }}>
              {formatCurrency(finance.actualSpentPaise)}
            </div>
          </div>
          <div className="rounded-lg border p-3" style={{ borderColor: 'var(--pr-divider)' }}>
            <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>Reimbursable</div>
            <div className="font-mono-tabular text-base font-bold" style={{ color: 'var(--pr-accent)' }}>
              {formatCurrency(finance.reimbursablePaise)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1 md:grid-cols-6">
          <input
            type="text"
            value={expDesc}
            onChange={(e) => setExpDesc(e.target.value)}
            placeholder="Expense description (e.g. JLCPCB Fab)"
            className="rounded-lg border px-2.5 py-1.5 text-xs md:col-span-2"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="number"
            step="0.01"
            value={expAmountRs}
            onChange={(e) => setExpAmountRs(e.target.value)}
            placeholder="Amount (INR)"
            className="rounded-lg border px-2.5 py-1.5 font-mono-tabular text-xs"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="date"
            value={expDate}
            onChange={(e) => setExpDate(e.target.value)}
            className="rounded-lg border px-2.5 py-1.5 text-xs"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <select
            value={expAccountId}
            onChange={(e) => setExpAccountId(e.target.value)}
            className="rounded-lg border px-2.5 py-1.5 text-xs"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          >
            <option value="">Account…</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void recordLinkedExpense()}
            className="rounded-lg px-3 py-1.5 text-xs font-semibold"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            Record Expense
          </button>
          <label className="flex cursor-pointer items-center gap-2 text-xs md:col-span-3" style={{ color: 'var(--pr-text-secondary)' }}>
            <input
              type="checkbox"
              checked={expReimbursable}
              onChange={(e) => setExpReimbursable(e.target.checked)}
            />
            Mark as reimbursable (college lab / client grant)
          </label>
          <input
            type="text"
            value={expCategory}
            onChange={(e) => setExpCategory(e.target.value)}
            placeholder="Money Category"
            className="rounded-lg border px-2.5 py-1 text-xs md:col-span-3"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
        </div>

        {finance.linkedTransactions.length > 0 && (
          <div className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
            {finance.linkedTransactions.map((tx) => (
              <div key={tx.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                <div>
                  <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>{tx.title || tx.description}</span>
                  <span className="ml-2 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                    {tx.date} · {tx.category}{tx.accountName ? ` · ${tx.accountName}` : ''}{tx.reimbursable ? ' · Reimbursable' : ''}
                  </span>
                </div>
                <span className="font-mono-tabular font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  {formatCurrency(tx.amountPaise)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Reusable + Add Component Allocation Modal */}
      <ProjectComponentAllocationModal
        open={allocPickerOpen}
        onClose={() => setAllocPickerOpen(false)}
        projects={projects}
        inventory={inventory}
        lockedProjectId={project.id}
        onAllocated={onRefresh}
        toast={toast}
      />

      {/* Lifecycle Action Modal (Edit Qty / Return / Transfer / Consume / Undo Consume) */}
      {modalState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div
            className="w-full max-w-md space-y-3 rounded-xl border p-5 shadow-xl"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <h4 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
              {modalState.kind === 'edit' && 'Edit Allocated Quantity'}
              {modalState.kind === 'return' && 'Return Component to Storage'}
              {modalState.kind === 'transfer' && 'Transfer Component to Another Project'}
              {modalState.kind === 'consume' && 'Mark Units Permanently Consumed / Lost'}
              {modalState.kind === 'reverse_consume' && 'Reverse Consumption Entry'}
            </h4>
            <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              {modalState.alloc.itemName || 'Component'} — currently {modalState.alloc.activeQuantity} active
              {modalState.alloc.consumedQuantity > 0 ? `, ${modalState.alloc.consumedQuantity} consumed` : ''}.
            </p>

            <div>
              <label className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--pr-text-secondary)' }}>
                {modalState.kind === 'edit' ? 'New active quantity (only delta adjusts stock)' : 'Quantity'}
              </label>
              <input
                type="number"
                min={modalState.kind === 'edit' ? 0 : 0.01}
                step="any"
                value={modalQty}
                onChange={(e) => setModalQty(e.target.value)}
                className="w-full rounded-lg border px-2.5 py-1.5 font-mono-tabular text-xs"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
            </div>

            {modalState.kind === 'edit' && Number(modalQty) < modalState.alloc.activeQuantity && (
              <div>
                <label className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--pr-text-secondary)' }}>
                  What should happen to the removed units?
                </label>
                <select
                  value={modalDecreaseAction}
                  onChange={(e) => setModalDecreaseAction(e.target.value as 'return' | 'transfer' | 'consume')}
                  className="w-full rounded-lg border px-2.5 py-1.5 text-xs"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  <option value="return">Return to storage</option>
                  <option value="transfer">Transfer to another project</option>
                  <option value="consume">Mark consumed / lost</option>
                </select>
              </div>
            )}

            {modalState.kind === 'reverse_consume' && (
              <div>
                <label className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--pr-text-secondary)' }}>
                  Restore units to
                </label>
                <select
                  value={modalRestoreTo}
                  onChange={(e) => setModalRestoreTo(e.target.value as 'project' | 'storage')}
                  className="w-full rounded-lg border px-2.5 py-1.5 text-xs"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  <option value="project">Active in this project</option>
                  <option value="storage">Available storage toolbox</option>
                </select>
              </div>
            )}

            {(modalState.kind === 'return' ||
              (modalState.kind === 'edit' && Number(modalQty) < modalState.alloc.activeQuantity && modalDecreaseAction === 'return') ||
              (modalState.kind === 'reverse_consume' && modalRestoreTo === 'storage')) && (
              <div>
                <label className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--pr-text-secondary)' }}>
                  Return Destination
                </label>
                <select
                  value={modalToolboxId}
                  onChange={(e) => setModalToolboxId(e.target.value)}
                  className="w-full rounded-lg border px-2.5 py-1.5 text-xs"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  <option value="__original__">
                    Original: {modalState.alloc.toolboxPathSnapshot || 'Unassigned Storage'}
                  </option>
                  <option value="__unassigned__">Unassigned Storage</option>
                  {toolboxes.map((tb) => (
                    <option key={tb.id} value={tb.id}>
                      {tb.pathText || tb.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {(modalState.kind === 'transfer' ||
              (modalState.kind === 'edit' && Number(modalQty) < modalState.alloc.activeQuantity && modalDecreaseAction === 'transfer')) && (
              <div>
                <label className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--pr-text-secondary)' }}>
                  Destination Project (never inflates Available stock)
                </label>
                <select
                  value={modalTargetProjectId}
                  onChange={(e) => setModalTargetProjectId(e.target.value)}
                  className="w-full rounded-lg border px-2.5 py-1.5 text-xs"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  {otherProjects.length === 0 && <option value="">No other projects</option>}
                  {otherProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--pr-text-secondary)' }}>
                Note (optional)
              </label>
              <input
                type="text"
                value={modalNotes}
                onChange={(e) => setModalNotes(e.target.value)}
                placeholder="Reason or reference note"
                className="w-full rounded-lg border px-2.5 py-1.5 text-xs"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalState(null)}
                className="rounded-lg border px-3 py-1.5 text-xs"
                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={modalBusy}
                onClick={() => void submitAllocModal()}
                className="rounded-lg px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                {modalBusy ? 'Saving...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Legacy unquantified link review modal */}
      {legacyReviewLink && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div
            className="w-full max-w-md space-y-3 rounded-xl border p-5 shadow-xl"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <h4 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
              Review Legacy Component Link
            </h4>
            <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              &ldquo;{legacyReviewLink.name}&rdquo; was saved before quantity-based stock tracking. Choose whether to deduct real stock now or keep it strictly as a reference.
            </p>
            <div>
              <label className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--pr-text-secondary)' }}>
                Quantity to allocate (if allocating stock)
              </label>
              <input
                type="number"
                min={0.01}
                step="any"
                value={legacyQty}
                onChange={(e) => setLegacyQty(e.target.value)}
                className="w-full rounded-lg border px-2.5 py-1.5 font-mono-tabular text-xs"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLegacyReviewLink(null)}
                className="rounded-lg border px-3 py-1.5 text-xs"
                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleLegacyDecision(legacyReviewLink, 'keep_reference')}
                className="rounded-lg border px-3 py-1.5 text-xs font-semibold"
                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
              >
                Keep as Reference
              </button>
              <button
                type="button"
                onClick={() => void handleLegacyDecision(legacyReviewLink, 'allocate')}
                className="rounded-lg px-3.5 py-1.5 text-xs font-semibold"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                Allocate Stock
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

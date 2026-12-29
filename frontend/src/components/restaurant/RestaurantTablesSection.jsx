import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle,
  Edit3,
  Grid,
  Plus,
  PlusCircle,
  QrCode,
  RefreshCw,
  Trash2,
  Users,
  X,
} from 'lucide-react';

const TABLE_STATUS_META = {
  available: {
    label: 'Available',
    bg: 'var(--rp-success-soft)',
    color: 'var(--rp-success)',
    border: 'var(--rp-success-border)',
  },
  reserved: {
    label: 'Reserved',
    bg: 'var(--rp-info-soft)',
    color: 'var(--rp-info)',
    border: 'var(--rp-info-border)',
  },
  occupied: {
    label: 'Occupied',
    bg: 'var(--rp-warning-soft)',
    color: 'var(--rp-warning)',
    border: 'var(--rp-warning-border)',
  },
  cleaning: {
    label: 'Cleaning',
    bg: '#F3E8FF',
    color: '#7E22CE',
    border: '#E9D5FF',
  },
  unavailable: {
    label: 'Unavailable',
    bg: 'var(--rp-danger-soft)',
    color: 'var(--rp-danger)',
    border: 'var(--rp-danger-border)',
  },
};

const formatTimeShort = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

export default function RestaurantTablesSection({
  tables,
  tableBusyId,
  statusMsg,
  statusError,
  onRefresh,
  onCreateTable,
  onUpdateTable,
  onDeleteTable,
  onUpdateTableStatus,
  onOpenScanner,
}) {
  const [newName, setNewName] = useState('');
  const [newSeats, setNewSeats] = useState('4');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState('');
  const [localMsg, setLocalMsg] = useState('');

  // Edit table modal state
  const [editingTable, setEditingTable] = useState(null);
  const [editName, setEditName] = useState('');
  const [editSeats, setEditSeats] = useState('');
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete confirmation modal state
  const [deletingTable, setDeletingTable] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [deletingBusy, setDeletingBusy] = useState(false);

  useEffect(() => {
    if (!editingTable && !deletingTable) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (!savingEdit) setEditingTable(null);
        if (!deletingBusy) setDeletingTable(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingTable, deletingTable, savingEdit, deletingBusy]);

  const totalSeats = tables.reduce((sum, t) => sum + Number(t.seats || 0), 0);
  const getOpStatus = (t) => t.operationalStatus || (t.isAvailable ? 'available' : 'unavailable');
  const availableCount = tables.filter((t) => getOpStatus(t) === 'available').length;
  const occupiedCount = tables.filter((t) => getOpStatus(t) === 'occupied').length;
  const reservedCount = tables.filter((t) => getOpStatus(t) === 'reserved').length;

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (creating) return;
    setFormError('');
    setLocalMsg('');

    const trimmed = newName.trim();
    const parsedSeats = Number(newSeats);
    if (!trimmed) {
      setFormError('Please enter a table name or number (e.g. Table 6).');
      return;
    }
    if (!Number.isInteger(parsedSeats) || parsedSeats < 1) {
      setFormError('Number of chairs must be a positive whole number (at least 1).');
      return;
    }

    setCreating(true);
    try {
      const result = await onCreateTable({ tableName: trimmed, seats: parsedSeats });
      if (result?.ok) {
        setNewName('');
        setNewSeats('4');
        setLocalMsg(result.message || `${trimmed} added.`);
      } else {
        setFormError(result?.error || 'Could not add table.');
      }
    } finally {
      setCreating(false);
    }
  };

  const openEditModal = (table) => {
    setEditError('');
    setEditName(table.tableName || '');
    setEditSeats(String(table.seats || 1));
    setEditingTable(table);
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editingTable || savingEdit) return;
    setEditError('');

    const trimmed = editName.trim();
    const parsedSeats = Number(editSeats);
    if (!trimmed) {
      setEditError('Table name or number cannot be empty.');
      return;
    }
    if (!Number.isInteger(parsedSeats) || parsedSeats < 1) {
      setEditError('Seating capacity must be a positive whole number (at least 1).');
      return;
    }

    setSavingEdit(true);
    try {
      const result = await onUpdateTable(editingTable._id, {
        tableName: trimmed,
        seats: parsedSeats,
      });
      if (result?.ok) {
        setEditingTable(null);
      } else {
        setEditError(result?.error || 'Could not save table changes.');
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingTable || deletingBusy) return;
    setDeleteError('');
    setDeletingBusy(true);
    try {
      const result = await onDeleteTable(deletingTable._id);
      if (result?.ok) {
        setDeletingTable(null);
      } else {
        setDeleteError(result?.error || 'Could not delete table.');
      }
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Add New Table Card */}
      <section className="rp-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[var(--rp-text)] flex items-center gap-2">
              <PlusCircle size={18} className="text-[#F97316]" /> Add New Table
            </h2>
            <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5">
              Create individual tables and manage chair counts. Staff assign single or combined tables upon order confirmation and scan customer QR upon arrival.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--rp-text-secondary)]">
            <span className="px-2.5 py-1 rounded-lg bg-[var(--rp-bg)] border border-[var(--rp-border)] font-semibold text-[var(--rp-text)]">
              {tables.length} Tables · {totalSeats} Total Chairs
            </span>
            {onOpenScanner && (
              <button
                type="button"
                onClick={onOpenScanner}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg rp-btn-primary text-xs font-semibold"
              >
                <QrCode size={14} /> Scan Customer QR
              </button>
            )}
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--rp-border)] bg-white hover:bg-[var(--rp-muted-surface)] text-xs font-semibold text-[var(--rp-text)] transition-colors"
            >
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
        </div>

        <form onSubmit={handleAddSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-5">
            <label htmlFor="rp-new-table-name" className="block text-xs font-semibold text-[var(--rp-text-secondary)] mb-1">
              Table Name or Number *
            </label>
            <input
              id="rp-new-table-name"
              type="text"
              required
              maxLength={50}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Table 6, Window 2"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--rp-border)] bg-white text-sm text-[var(--rp-text)]"
            />
          </div>

          <div className="sm:col-span-4">
            <label htmlFor="rp-new-table-seats" className="block text-xs font-semibold text-[var(--rp-text-secondary)] mb-1">
              Number of Chairs *
            </label>
            <input
              id="rp-new-table-seats"
              type="number"
              required
              min="1"
              step="1"
              value={newSeats}
              onChange={(e) => setNewSeats(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--rp-border)] bg-white text-sm text-[var(--rp-text)]"
            />
          </div>

          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={creating}
              className="w-full py-2.5 px-4 rp-btn-primary text-sm inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Plus size={16} />
              <span>{creating ? 'Adding...' : 'Add Table'}</span>
            </button>
          </div>
        </form>

        {formError && (
          <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-semibold border bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]">
            <AlertCircle size={15} className="shrink-0" />
            <span>{formError}</span>
          </div>
        )}
        {(localMsg || statusMsg) && (
          <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-semibold border bg-[#F0FDF4] border-[#BBF7D0] text-[#16A34A]">
            <CheckCircle size={15} className="shrink-0" />
            <span>{localMsg || statusMsg}</span>
          </div>
        )}
        {statusError && (
          <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-semibold border bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]">
            <AlertCircle size={15} className="shrink-0" />
            <span>{statusError}</span>
          </div>
        )}
      </section>

      {/* Table Directory Cards */}
      <section className="rp-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rp-border)] pb-3">
          <div>
            <h2 className="text-base font-bold text-[var(--rp-text)] flex items-center gap-2">
              <Grid size={18} className="text-[#F97316]" /> Floor Tables ({tables.length})
            </h2>
            <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5">
              {availableCount} available · {reservedCount} reserved · {occupiedCount} occupied
            </p>
          </div>
        </div>

        {tables.length === 0 ? (
          <div className="py-10 text-center rounded-xl border border-dashed border-[var(--rp-border)] bg-[var(--rp-bg)] space-y-2">
            <Grid size={28} className="mx-auto text-[var(--rp-text-secondary)]" />
            <p className="text-sm font-semibold text-[var(--rp-text)]">No tables created yet</p>
            <p className="text-xs text-[var(--rp-text-secondary)]">
              Add your first table using the form above so customers can reserve seats.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {tables.map((table) => {
              const opStatus = getOpStatus(table);
              const meta = TABLE_STATUS_META[opStatus] || TABLE_STATUS_META.available;
              const isBusy = tableBusyId === table._id;
              const activeBk = table.activeBooking;

              return (
                <article
                  key={table._id}
                  className="rp-card p-4 flex flex-col justify-between gap-3 bg-white"
                >
                  <div className="space-y-3">
                    {/* Title & Operational Status */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-base font-bold text-[var(--rp-text)] truncate">
                          {table.tableName}
                        </h3>
                      </div>
                      <span
                        className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shrink-0"
                        style={{
                          backgroundColor: meta.bg,
                          color: meta.color,
                          borderColor: meta.border,
                        }}
                      >
                        {meta.label}
                      </span>
                    </div>

                    {/* Chair Controls */}
                    <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--rp-bg)] border border-[var(--rp-border)]">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--rp-text)]">
                        <Users size={14} className="text-[var(--rp-text-secondary)]" />
                        <span>{table.seats} Chair{Number(table.seats) === 1 ? '' : 's'}</span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy || Number(table.seats) <= 1}
                          onClick={() => onUpdateTable(table._id, { seats: Math.max(1, Number(table.seats) - 1) })}
                          aria-label={`Remove chair from ${table.tableName}`}
                          className="w-7 h-7 rounded-lg border border-[var(--rp-border)] bg-white text-sm font-bold text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)] disabled:opacity-40"
                        >
                          −
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onUpdateTable(table._id, { seats: Number(table.seats || 0) + 1 })}
                          aria-label={`Add chair to ${table.tableName}`}
                          className="w-7 h-7 rounded-lg border border-[#FED7AA] bg-[#FFF7ED] text-sm font-bold text-[#EA580C] hover:bg-[#FFEDD5] disabled:opacity-40"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {/* Active / Upcoming Reservation Snippet */}
                    {activeBk ? (
                      <div className="p-2.5 rounded-xl bg-[#F8F9FC] border border-[var(--rp-border)] text-xs space-y-1">
                        <p className="font-semibold text-[var(--rp-text)] truncate">
                          {activeBk.customerName} ({activeBk.numberOfPeople} guests)
                        </p>
                        {activeBk.isCombinedBooking && activeBk.assignedTableNames?.length > 1 && (
                          <p className="text-[11px] font-semibold text-[#EA580C]">
                            Combined: {activeBk.assignedTableNames.join(' + ')}
                          </p>
                        )}
                        <p className="text-[11px] text-[var(--rp-text-secondary)]">
                          {formatTimeShort(activeBk.reservationStart || activeBk.bookingTime)} · Status: {activeBk.status}
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--rp-text-secondary)] py-1">
                        No immediate reservation
                      </p>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="space-y-2 pt-2 border-t border-[var(--rp-border)]">
                    <div className="grid grid-cols-2 gap-1.5">
                      {opStatus !== 'occupied' && opStatus !== 'unavailable' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onUpdateTableStatus(table._id, 'occupied')}
                          className="text-[11px] font-semibold px-2 py-1.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-[#D97706] hover:bg-[#FEF3C7] disabled:opacity-50"
                        >
                          Mark Occupied
                        </button>
                      )}
                      {opStatus === 'occupied' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onUpdateTableStatus(table._id, 'cleaning')}
                          className="text-[11px] font-semibold px-2 py-1.5 rounded-lg border border-[#E9D5FF] bg-[#F3E8FF] text-[#7E22CE] hover:bg-[#E9D5FF] disabled:opacity-50"
                        >
                          Mark Cleaning
                        </button>
                      )}
                      {opStatus !== 'available' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onUpdateTableStatus(table._id, 'available')}
                          className="text-[11px] font-semibold px-2 py-1.5 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] text-[#16A34A] hover:bg-[#DCFCE7] disabled:opacity-50"
                        >
                          Mark Available
                        </button>
                      )}
                      {opStatus !== 'unavailable' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onUpdateTableStatus(table._id, 'unavailable')}
                          className="text-[11px] font-semibold px-2 py-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2] disabled:opacity-50"
                        >
                          Set Unavailable
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openEditModal(table)}
                        className="flex-1 inline-flex items-center justify-center gap-1 text-xs font-semibold py-1.5 px-2.5 rounded-lg border border-[var(--rp-border)] bg-white text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)] disabled:opacity-50"
                      >
                        <Edit3 size={13} /> Edit
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setDeleteError('');
                          setDeletingTable(table);
                        }}
                        aria-label={`Delete ${table.tableName}`}
                        title="Delete Table"
                        className="inline-flex items-center justify-center p-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2] disabled:opacity-50"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Edit Table Modal */}
      {editingTable && (
        <div
          className="fixed inset-0 z-50 bg-zinc-950/45 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rp-edit-table-title"
        >
          <div className="bg-white border border-[var(--rp-border)] rounded-2xl w-full max-w-md p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 id="rp-edit-table-title" className="text-base font-bold text-[var(--rp-text)]">
                  Edit {editingTable.tableName}
                </h3>
                <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5">
                  Rename the table or adjust its seating capacity.
                </p>
              </div>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditingTable(null)}
                aria-label="Close edit table dialog"
                className="p-1.5 rounded-lg text-[var(--rp-text-secondary)] hover:bg-[var(--rp-muted-surface)]"
              >
                <X size={16} />
              </button>
            </div>

            {editError && (
              <div className="flex items-start gap-2 p-3 rounded-xl text-xs font-semibold border bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]">
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                <span>{editError}</span>
              </div>
            )}

            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label htmlFor="rp-edit-table-name" className="block text-xs font-semibold text-[var(--rp-text-secondary)] mb-1">
                  Table Name or Number *
                </label>
                <input
                  id="rp-edit-table-name"
                  type="text"
                  required
                  maxLength={50}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--rp-border)] text-sm text-[var(--rp-text)]"
                />
              </div>

              <div>
                <label htmlFor="rp-edit-table-seats" className="block text-xs font-semibold text-[var(--rp-text-secondary)] mb-1">
                  Number of Chairs *
                </label>
                <input
                  id="rp-edit-table-seats"
                  type="number"
                  required
                  min="1"
                  step="1"
                  value={editSeats}
                  onChange={(e) => setEditSeats(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--rp-border)] text-sm text-[var(--rp-text)]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => setEditingTable(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold border border-[var(--rp-border)] bg-white text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-xl text-xs rp-btn-primary disabled:opacity-50"
                >
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Table Confirmation Dialog */}
      {deletingTable && (
        <div
          className="fixed inset-0 z-50 bg-zinc-950/45 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rp-delete-table-title"
        >
          <div className="bg-white border border-[var(--rp-border)] rounded-2xl w-full max-w-md p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] flex items-center justify-center shrink-0">
                  <Trash2 size={18} />
                </div>
                <div>
                  <h3 id="rp-delete-table-title" className="text-base font-bold text-[var(--rp-text)]">
                    Delete {deletingTable.tableName}?
                  </h3>
                  <p className="text-xs text-[var(--rp-text-secondary)] mt-1 leading-relaxed">
                    This permanently removes {deletingTable.tableName} ({deletingTable.seats} chairs). Tables with active or upcoming reservations cannot be deleted, while past completed bookings stay preserved.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => setDeletingTable(null)}
                aria-label="Close delete table dialog"
                className="p-1.5 rounded-lg text-[var(--rp-text-secondary)] hover:bg-[var(--rp-muted-surface)]"
              >
                <X size={16} />
              </button>
            </div>

            {deleteError && (
              <div className="flex items-start gap-2 p-3 rounded-xl text-xs font-semibold border bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]">
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => setDeletingTable(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold border border-[var(--rp-border)] bg-white text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingBusy}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] text-white disabled:opacity-50"
              >
                {deletingBusy ? 'Deleting...' : 'Delete Table'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


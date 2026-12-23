import React, { useState } from 'react';
import { AlertTriangle, X, Loader2, Trash2, CheckCircle2 } from 'lucide-react';
import { sheetApi } from '../api/sheetApi';

const CHUNK = 200;

/**
 * Confirms and runs a bulk delete (void) of sheet lots.
 * Voided lots are hidden from the inventory but stay in the database with an
 * event and audit log entry, so a delete can be traced and recovered.
 */
export default function BulkDeleteSheetsModal({ sheets = [], onClose, onDone }) {
  const [reason, setReason] = useState('Old / nill stock cleanup');
  const [confirmed, setConfirmed] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  if (!sheets.length) return null;

  const withStock = sheets.filter((s) => (s.current_quantity || 0) > 0);
  const stockSheets = withStock.reduce((n, s) => n + (s.current_quantity || 0), 0);
  const nillCount = sheets.length - withStock.length;
  const mustConfirm = withStock.length > 0;

  const run = async () => {
    setRunning(true);
    setError('');
    const ids = sheets.map((s) => s.id);
    const total = { voided: 0, failed: 0, failures: [] };
    try {
      for (let i = 0; i < ids.length; i += CHUNK) {
        const res = await sheetApi.bulkVoid(ids.slice(i, i + CHUNK), reason.trim() || undefined);
        const d = res?.data || {};
        total.voided += d.voided_count || 0;
        total.failed += d.failed_count || 0;
        (d.results || []).filter((r) => !r.success).forEach((r) => total.failures.push(r));
        setProgress(Math.min(ids.length, i + CHUNK));
      }
      setResult(total);
    } catch (err) {
      setError(err?.message || 'Delete failed. Nothing more was deleted.');
      if (total.voided) setResult(total);
    } finally {
      setRunning(false);
    }
  };

  const finish = () => (result ? onDone?.(result) : onClose?.());

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <h3 className="flex items-center gap-2 text-sm font-black text-gray-900">
            <Trash2 size={16} className="text-rose-600" />
            Delete {sheets.length} sheet lot{sheets.length === 1 ? '' : 's'}
          </h3>
          <button onClick={finish} disabled={running} className="p-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 disabled:opacity-40" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4 overflow-y-auto text-xs">
          {result ? (
            <div className="space-y-3">
              <div className="flex items-start gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
                <div>{result.voided} lot{result.voided === 1 ? '' : 's'} deleted.{result.failed ? ` ${result.failed} could not be deleted.` : ''}</div>
              </div>
              {result.failures.length > 0 && (
                <ul className="list-disc pl-5 text-rose-700 space-y-0.5">
                  {result.failures.slice(0, 10).map((f) => <li key={f.id}>{f.message}</li>)}
                </ul>
              )}
              {error && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold">{error}</div>}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Nill (balance 0)</div>
                  <div className="text-lg font-black text-gray-900">{nillCount}</div>
                </div>
                <div className={`p-3 rounded-xl border ${withStock.length ? 'bg-amber-50 border-amber-300' : 'bg-slate-50 border-slate-200'}`}>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Still have stock</div>
                  <div className="text-lg font-black text-gray-900">
                    {withStock.length}
                    {withStock.length > 0 && <span className="text-xs font-bold text-amber-700"> · {stockSheets.toLocaleString()} sheets</span>}
                  </div>
                </div>
              </div>

              <div className="max-h-40 overflow-y-auto rounded-xl border border-gray-200 divide-y divide-gray-100">
                {sheets.slice(0, 200).map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                    <span className="truncate"><span className="font-mono font-bold text-gray-500">#{s.sr_no}</span> {s.party_name}{s.job_name ? ` · ${s.job_name}` : ''}</span>
                    <span className={`shrink-0 font-mono ${s.current_quantity > 0 ? 'text-amber-700 font-bold' : 'text-gray-400'}`}>{(s.current_quantity || 0).toLocaleString()}</span>
                  </div>
                ))}
                {sheets.length > 200 && <div className="px-3 py-1.5 text-gray-400">…and {sheets.length - 200} more</div>}
              </div>

              <label className="block space-y-1">
                <span className="font-bold text-gray-700">Reason (saved in the audit log)</span>
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className="w-full px-3 py-2 rounded-lg border border-gray-300 focus:border-rose-400 focus:ring-2 focus:ring-rose-100 outline-none" />
              </label>

              <p className="text-gray-500">
                Deleted lots disappear from the inventory, dashboard totals and reports. They stay saved in the database with their full history, and an Admin can still view them as voided records.
              </p>

              {mustConfirm && (
                <label className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 font-semibold cursor-pointer">
                  <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600" />
                  <input type="checkbox" className="mt-0.5 accent-rose-600" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                  <span>{withStock.length} selected lot{withStock.length === 1 ? ' still has' : 's still have'} stock. I want to delete them anyway.</span>
                </label>
              )}

              {error && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold">{error}</div>}
              {running && <div className="text-gray-500 font-semibold">Deleting… {progress} / {sheets.length}</div>}
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 px-5 py-4 border-t border-gray-100 bg-gray-50/60">
          {result ? (
            <button onClick={finish} className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Done</button>
          ) : (
            <>
              <button onClick={onClose} disabled={running} className="px-4 py-2 rounded-lg border border-gray-300 bg-white text-gray-700 text-xs font-bold hover:bg-gray-50 disabled:opacity-40">Cancel</button>
              <button
                onClick={run}
                disabled={running || (mustConfirm && !confirmed)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {running ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                Delete {sheets.length} lot{sheets.length === 1 ? '' : 's'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

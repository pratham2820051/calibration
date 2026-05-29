import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';

interface AuditEntry {
  audit_id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  changed_by: string;
  old_values: any;
  new_values: any;
  notes: string;
  created_at: string;
}

const ACTION_STYLE: Record<string, string> = {
  CREATE:     'bg-green-100 text-green-800 border-green-200',
  UPDATE:     'bg-blue-100 text-blue-800 border-blue-200',
  DELETE:     'bg-red-100 text-red-800 border-red-200',
  ALLOCATE:   'bg-purple-100 text-purple-800 border-purple-200',
  DEALLOCATE: 'bg-orange-100 text-orange-800 border-orange-200',
  IMPORT:     'bg-yellow-100 text-yellow-800 border-yellow-200',
};

const ENTITY_ICON: Record<string, string> = {
  gauge:      '🔧',
  allocation: '🔗',
  import:     '📥',
};

function DiffView({ oldVals, newVals }: { oldVals: any; newVals: any }) {
  if (!oldVals && !newVals) return null;

  // For CREATE/IMPORT just show new values as a simple table
  if (!oldVals && newVals) {
    const entries = Object.entries(newVals).filter(([, v]) => v !== null && v !== undefined && v !== '');
    return (
      <div className="mt-3 bg-green-50 border border-green-200 rounded-lg overflow-hidden">
        <div className="px-3 py-1.5 bg-green-100 text-xs font-semibold text-green-800">New Values</div>
        <div className="divide-y divide-green-100">
          {entries.map(([k, v]) => (
            <div key={k} className="flex px-3 py-1.5 text-xs">
              <span className="w-40 flex-shrink-0 text-gray-500 font-medium">{k.replace(/_/g, ' ')}</span>
              <span className="text-gray-800 break-all">{String(v)}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // For DELETE show old values
  if (oldVals && !newVals) {
    const entries = Object.entries(oldVals).filter(([, v]) => v !== null && v !== undefined && v !== '');
    return (
      <div className="mt-3 bg-red-50 border border-red-200 rounded-lg overflow-hidden">
        <div className="px-3 py-1.5 bg-red-100 text-xs font-semibold text-red-800">Deleted Values</div>
        <div className="divide-y divide-red-100">
          {entries.map(([k, v]) => (
            <div key={k} className="flex px-3 py-1.5 text-xs">
              <span className="w-40 flex-shrink-0 text-gray-500 font-medium">{k.replace(/_/g, ' ')}</span>
              <span className="text-gray-500 line-through break-all">{String(v)}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // For UPDATE show changed fields side by side
  const allKeys = Array.from(new Set([...Object.keys(oldVals || {}), ...Object.keys(newVals || {})]));
  const changedKeys = allKeys.filter(k => {
    const skip = ['updated_at', 'created_at'];
    if (skip.includes(k)) return false;
    return String(oldVals?.[k] ?? '') !== String(newVals?.[k] ?? '');
  });

  if (changedKeys.length === 0) return (
    <p className="mt-2 text-xs text-gray-400 italic">No field changes detected.</p>
  );

  return (
    <div className="mt-3 border border-gray-200 rounded-lg overflow-hidden">
      <div className="grid grid-cols-3 px-3 py-1.5 bg-gray-100 text-xs font-semibold text-gray-600">
        <span>Field</span><span className="text-red-600">Before</span><span className="text-green-600">After</span>
      </div>
      <div className="divide-y divide-gray-100">
        {changedKeys.map(k => (
          <div key={k} className="grid grid-cols-3 px-3 py-1.5 text-xs">
            <span className="text-gray-500 font-medium">{k.replace(/_/g, ' ')}</span>
            <span className="text-red-600 break-all pr-2">{String(oldVals?.[k] ?? '—')}</span>
            <span className="text-green-700 break-all">{String(newVals?.[k] ?? '—')}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const Audit: React.FC = () => {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [filterEntityId, setFilterEntityId] = useState('');
  const [filterAction, setFilterAction] = useState('');
  const [filterType, setFilterType] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const fetchEntries = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '15' });
      if (filterEntityId) params.append('gauge_id', filterEntityId);
      if (filterAction)   params.append('action', filterAction);
      if (filterType)     params.append('entity_type', filterType);
      const res = await axios.get(`/api/audit?${params}`);
      setEntries(res.data.data || []);
      setTotal(res.data.total || 0);
      setTotalPages(res.data.total_pages || 1);
    } catch (e) {
      console.error('Failed to fetch audit log', e);
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, [page, filterEntityId, filterAction, filterType]);

  useEffect(() => { fetchEntries(); }, [fetchEntries]);

  const toggleExpand = (id: string) => {
    setExpanded(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const resetFilters = () => {
    setFilterEntityId(''); setFilterAction(''); setFilterType(''); setPage(1);
  };

  return (
    <div className="px-4 py-6 sm:px-0">
      <div className="bg-white shadow rounded-xl">

        {/* Header */}
        <div className="px-5 py-4 border-b flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Audit Log</h1>
            <p className="text-xs text-gray-400 mt-0.5">{total} total entries</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text" placeholder="Filter by ID…"
              className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm w-36 focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={filterEntityId}
              onChange={e => { setFilterEntityId(e.target.value); setPage(1); }}
            />
            <select
              className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={filterAction}
              onChange={e => { setFilterAction(e.target.value); setPage(1); }}
            >
              <option value="">All Actions</option>
              {['CREATE','UPDATE','DELETE','ALLOCATE','DEALLOCATE','IMPORT'].map(a => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
            <select
              className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={filterType}
              onChange={e => { setFilterType(e.target.value); setPage(1); }}
            >
              <option value="">All Types</option>
              <option value="gauge">Gauge</option>
              <option value="allocation">Allocation</option>
              <option value="import">Import</option>
            </select>
            {(filterEntityId || filterAction || filterType) && (
              <button onClick={resetFilters} className="text-xs text-gray-500 hover:text-red-600 underline">Clear</button>
            )}
          </div>
        </div>

        {/* Entries */}
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-600" />
          </div>
        ) : entries.length === 0 ? (
          <div className="text-center py-20">
            <p className="text-4xl mb-3">📋</p>
            <p className="text-gray-500 font-medium">No audit entries found</p>
            <p className="text-gray-400 text-sm mt-1">Actions like creating, editing, or allocating gauges will appear here</p>
          </div>
        ) : (
          <ul className="divide-y divide-gray-100">
            {entries.map(entry => {
              const isExpanded = expanded.has(entry.audit_id);
              const hasDetails = entry.old_values || entry.new_values;
              const style = ACTION_STYLE[entry.action] ?? 'bg-gray-100 text-gray-700 border-gray-200';
              const icon = ENTITY_ICON[entry.entity_type] ?? '📄';

              return (
                <li key={entry.audit_id} className="px-5 py-3 hover:bg-gray-50 transition-colors">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <span className="text-xl mt-0.5 flex-shrink-0">{icon}</span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${style}`}>
                            {entry.action}
                          </span>
                          <span className="text-sm font-semibold text-gray-900">{entry.entity_id || '—'}</span>
                          <span className="text-xs text-gray-400 capitalize">{entry.entity_type}</span>
                        </div>
                        <div className="flex items-center gap-3 mt-1 text-xs text-gray-500">
                          <span>👤 {entry.changed_by || 'system'}</span>
                          <span>🕐 {new Date(entry.created_at).toLocaleString()}</span>
                        </div>
                        {isExpanded && hasDetails && (
                          <DiffView oldVals={entry.old_values} newVals={entry.new_values} />
                        )}
                      </div>
                    </div>
                    {hasDetails && (
                      <button
                        onClick={() => toggleExpand(entry.audit_id)}
                        className="flex-shrink-0 text-xs text-blue-600 hover:text-blue-800 font-medium mt-1"
                      >
                        {isExpanded ? '▲ Hide' : '▼ Details'}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="px-5 py-3 border-t flex items-center justify-between">
            <span className="text-sm text-gray-500">Page {page} of {totalPages}</span>
            <div className="flex gap-2">
              <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}
                className="px-3 py-1.5 text-sm font-medium bg-gray-100 rounded-lg hover:bg-gray-200 disabled:opacity-40">
                ← Prev
              </button>
              <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}
                className="px-3 py-1.5 text-sm font-medium bg-gray-100 rounded-lg hover:bg-gray-200 disabled:opacity-40">
                Next →
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Audit;

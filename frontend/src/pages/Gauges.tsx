import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { useWebSocket } from '../contexts/WebSocketContext';
import { useAuth } from '../contexts/AuthContext';

interface Gauge {
  gauge_id: string;
  gauge_type: string;
  location: string;
  calibration_frequency: number;
  last_calibration_date: string;
  next_calibration_date: string;
  produced_quantity: number;
  max_capacity: number;
  remaining_capacity: number;
  capacity_percentage: number;
  status: 'safe' | 'near_limit' | 'calibration_required' | 'overdue';
  notes: string;
  last_modified_by: string;
  created_at: string;
  updated_at: string;
}

interface Pipeline {
  pipeline_id: number;
  pipeline_name: string;
  cell_name: string;
}

interface Allocation {
  allocation_id: number;
  gauge_id: string;
  pipeline_id: number;
  pipeline_name: string;
  cell_name: string;
  allocation_pct: number;
  effective_from: string;
}

const STATUS_COLOR: Record<string, string> = {
  safe: 'bg-green-100 text-green-800',
  near_limit: 'bg-yellow-100 text-yellow-800',
  calibration_required: 'bg-orange-100 text-orange-800',
  overdue: 'bg-red-100 text-red-800',
};

// ── Allocate Modal ─────────────────────────────────────────────────────────────
interface AllocateModalProps { gauge: Gauge; onClose: () => void; }

const AllocateModal: React.FC<AllocateModalProps> = ({ gauge, onClose }) => {
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState('');
  const [allocPct, setAllocPct] = useState(100);
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().split('T')[0]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    axios.get('/api/pipelines').then(r => setPipelines(r.data.data)).catch(console.error);
    loadAllocations();
  }, []);

  const loadAllocations = () =>
    axios.get(`/api/gauges/${gauge.gauge_id}/allocations`)
      .then(r => setAllocations(r.data.data)).catch(console.error);

  const totalAllocated = allocations.reduce((s, a) => s + a.allocation_pct, 0);

  const handleAllocate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPipelineId) { setError('Select a pipeline first.'); return; }
    setSaving(true); setError(''); setSuccess('');
    try {
      await axios.post('/api/allocations', {
        gauge_id: gauge.gauge_id,
        pipeline_id: Number(selectedPipelineId),
        allocation_pct: allocPct,
        effective_from: effectiveFrom,
      });
      const pl = pipelines.find(p => p.pipeline_id === Number(selectedPipelineId));
      setSuccess(`Allocated to ${pl?.pipeline_name ?? 'pipeline'} successfully!`);
      setSelectedPipelineId('');
      setAllocPct(100);
      loadAllocations();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Allocation failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (allocId: number) => {
    await axios.delete(`/api/allocations/${allocId}`).catch(console.error);
    loadAllocations();
  };

  const unallocatedPipelines = pipelines.filter(
    p => !allocations.some(a => a.pipeline_id === p.pipeline_id)
  );

  const pct = gauge.capacity_percentage ?? 0;
  const barColor = pct >= 90 ? 'bg-red-500' : pct >= 80 ? 'bg-orange-400' : pct >= 60 ? 'bg-yellow-400' : 'bg-green-500';

  return createPortal(
    <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4" style={{ zIndex: 9999 }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl flex flex-col" style={{ maxHeight: '90vh' }}>

        {/* Header */}
        <div className="px-6 py-4 border-b flex items-start justify-between">
          <div>
            <h3 className="text-lg font-bold text-gray-900">Allocate to Pipeline</h3>
            <div className="flex items-center gap-2 mt-1">
              <span className="text-sm font-semibold text-gray-700">{gauge.gauge_id}</span>
              <span className="text-xs text-gray-400">·</span>
              <span className="text-sm text-gray-500">{gauge.gauge_type}</span>
              {gauge.location && <><span className="text-xs text-gray-400">·</span><span className="text-xs text-gray-400">{gauge.location}</span></>}
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-2xl leading-none mt-0.5">×</button>
        </div>

        <div className="overflow-y-auto flex-1 px-6 py-4 space-y-5">

          {/* Gauge capacity summary */}
          <div className="bg-gray-50 rounded-xl p-4">
            <div className="flex justify-between text-xs text-gray-500 mb-1.5">
              <span>Capacity used</span>
              <span className={`font-bold ${pct >= 90 ? 'text-red-600' : pct >= 80 ? 'text-orange-500' : 'text-gray-700'}`}>{pct.toFixed(1)}%</span>
            </div>
            <div className="w-full bg-gray-200 rounded-full h-2.5">
              <div className={`h-2.5 rounded-full ${barColor}`} style={{ width: `${Math.min(pct, 100)}%` }} />
            </div>
            <div className="flex justify-between text-xs text-gray-400 mt-1.5">
              <span>{gauge.produced_quantity?.toFixed(0)} produced</span>
              <span className={`font-medium ${STATUS_COLOR[gauge.status]?.includes('red') ? 'text-red-600' : 'text-gray-600'}`}>
                {gauge.status?.replace(/_/g, ' ')}
              </span>
              <span>{gauge.max_capacity?.toFixed(0)} max</span>
            </div>
          </div>

          {/* Current allocations */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-sm font-semibold text-gray-800">Current Allocations</h4>
              {allocations.length > 0 && (
                <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${totalAllocated > 100 ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
                  {totalAllocated}% total
                </span>
              )}
            </div>
            {allocations.length === 0 ? (
              <div className="border-2 border-dashed border-gray-200 rounded-xl py-6 text-center">
                <p className="text-sm text-gray-400">Not allocated to any pipeline yet</p>
              </div>
            ) : (
              <div className="space-y-2">
                {allocations.map(a => (
                  <div key={a.allocation_id} className="flex items-center justify-between bg-blue-50 border border-blue-100 rounded-xl px-4 py-3">
                    <div>
                      <p className="text-sm font-semibold text-gray-900">{a.pipeline_name}</p>
                      {a.cell_name && <p className="text-xs text-gray-500">Cell: {a.cell_name}</p>}
                      <p className="text-xs text-gray-400 mt-0.5">From: {a.effective_from}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-lg font-bold text-blue-600">{a.allocation_pct}%</span>
                      <button onClick={() => handleRemove(a.allocation_id)}
                        className="text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg p-1 transition-colors" title="Remove">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Add allocation form */}
          <div className="border-t pt-4">
            <h4 className="text-sm font-semibold text-gray-800 mb-3">Add to Pipeline</h4>
            {success && (
              <div className="mb-3 flex items-center gap-2 bg-green-50 border border-green-200 text-green-700 text-sm px-3 py-2 rounded-lg">
                <svg className="w-4 h-4 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd"/></svg>
                {success}
              </div>
            )}
            {error && (
              <div className="mb-3 flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2 rounded-lg">
                <svg className="w-4 h-4 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd"/></svg>
                {error}
              </div>
            )}
            <form onSubmit={handleAllocate} className="space-y-3">
              {/* Pipeline selector as cards */}
              {unallocatedPipelines.length === 0 ? (
                <p className="text-xs text-gray-400 italic text-center py-2">All pipelines are already allocated.</p>
              ) : (
                <div className="grid grid-cols-1 gap-2">
                  {unallocatedPipelines.map(p => (
                    <label key={p.pipeline_id}
                      className={`flex items-center gap-3 border-2 rounded-xl px-4 py-3 cursor-pointer transition-all ${
                        selectedPipelineId === String(p.pipeline_id)
                          ? 'border-blue-500 bg-blue-50'
                          : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                      }`}>
                      <input type="radio" name="pipeline" className="accent-blue-600"
                        value={p.pipeline_id}
                        checked={selectedPipelineId === String(p.pipeline_id)}
                        onChange={e => setSelectedPipelineId(e.target.value)} />
                      <div>
                        <p className="text-sm font-semibold text-gray-900">{p.pipeline_name}</p>
                        {p.cell_name && <p className="text-xs text-gray-500">Cell: {p.cell_name}</p>}
                      </div>
                    </label>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Allocation %</label>
                  <input type="number" min={1} max={100}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    value={allocPct} onChange={e => setAllocPct(Number(e.target.value))} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Effective From</label>
                  <input type="date"
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    value={effectiveFrom} onChange={e => setEffectiveFrom(e.target.value)} />
                </div>
              </div>
              <button type="submit" disabled={saving || !selectedPipelineId || unallocatedPipelines.length === 0}
                className="w-full py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-gray-300 disabled:cursor-not-allowed rounded-xl transition-colors">
                {saving ? 'Allocating…' : '✓ Confirm Allocation'}
              </button>
            </form>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t bg-gray-50 rounded-b-2xl">
          <button onClick={onClose} className="text-sm text-gray-500 hover:text-gray-700 font-medium">Close</button>
        </div>
      </div>
    </div>,
    document.body
  );
};

// ── Gauge Form Modal ───────────────────────────────────────────────────────────
interface GaugeFormProps { gauge: Gauge | null; onSave: (data: Partial<Gauge>) => void; onCancel: () => void; }

const GaugeForm: React.FC<GaugeFormProps> = ({ gauge, onSave, onCancel }) => {
  const [formData, setFormData] = useState({
    gauge_id: gauge?.gauge_id || '',
    gauge_type: gauge?.gauge_type || '',
    location: gauge?.location || '',
    calibration_frequency: gauge?.calibration_frequency || 12,
    last_calibration_date: gauge?.last_calibration_date?.split('T')[0] || new Date().toISOString().split('T')[0],
    produced_quantity: gauge?.produced_quantity || 0,
    max_capacity: gauge?.max_capacity || 1000,
    monthly_usage: 0,
    notes: gauge?.notes || '',
    last_modified_by: 'Web Interface',
  });

  return createPortal(
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4" style={{ zIndex: 9999 }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-y-auto" style={{ maxHeight: '90vh' }}>
        <div className="px-6 py-4 border-b flex items-center justify-between">
          <h3 className="text-lg font-bold text-gray-900">{gauge ? 'Edit Gauge' : 'Add New Gauge'}</h3>
          <button onClick={onCancel} className="text-gray-400 hover:text-gray-700 text-2xl leading-none">×</button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); onSave(formData); }} className="px-6 py-4 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Gauge ID *</label>
              <input type="text" required disabled={!!gauge}
                className="block w-full border border-gray-300 rounded-lg px-3 py-2 text-sm disabled:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={formData.gauge_id} onChange={e => setFormData({ ...formData, gauge_id: e.target.value })} />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Gauge Type *</label>
              <input type="text" required
                className="block w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={formData.gauge_type} onChange={e => setFormData({ ...formData, gauge_type: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Location</label>
            <input type="text"
              className="block w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={formData.location} onChange={e => setFormData({ ...formData, location: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Max Capacity *</label>
              <input type="number" required min="1"
                className="block w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={formData.max_capacity} onChange={e => setFormData({ ...formData, max_capacity: parseFloat(e.target.value) })} />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Produced Quantity</label>
              <input type="number" min="0"
                className="block w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={formData.produced_quantity} onChange={e => setFormData({ ...formData, produced_quantity: parseFloat(e.target.value) })} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Monthly Usage</label>
              <input type="number" min="0"
                className="block w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={formData.monthly_usage} onChange={e => setFormData({ ...formData, monthly_usage: parseFloat(e.target.value) })} />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Calibration Interval (months)</label>
              <input type="number" required min="1"
                className="block w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={formData.calibration_frequency} onChange={e => setFormData({ ...formData, calibration_frequency: parseInt(e.target.value) })} />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Last Calibration Date *</label>
            <input type="date" required
              className="block w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={formData.last_calibration_date} onChange={e => setFormData({ ...formData, last_calibration_date: e.target.value })} />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Notes</label>
            <textarea rows={2}
              className="block w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={formData.notes} onChange={e => setFormData({ ...formData, notes: e.target.value })} />
          </div>
          <div className="flex justify-end gap-3 pt-2 pb-2">
            <button type="button" onClick={onCancel} className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200">Cancel</button>
            <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700">{gauge ? 'Update' : 'Create'}</button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};

// ── Main Gauges Page ───────────────────────────────────────────────────────────
const Gauges: React.FC = () => {
  const [gauges, setGauges] = useState<Gauge[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingGauge, setEditingGauge] = useState<Gauge | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [allocatingGauge, setAllocatingGauge] = useState<Gauge | null>(null);
  const { socket } = useWebSocket();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'operator';

  useEffect(() => { fetchGauges(); }, []);

  useEffect(() => {
    if (!socket) return;
    socket.on('gauge_created', fetchGauges);
    socket.on('gauge_updated', fetchGauges);
    socket.on('gauge_deleted', fetchGauges);
    return () => {
      socket.off('gauge_created', fetchGauges);
      socket.off('gauge_updated', fetchGauges);
      socket.off('gauge_deleted', fetchGauges);
    };
  }, [socket]);

  const fetchGauges = async () => {
    try {
      const r = await axios.get('/api/gauges');
      setGauges(r.data.data);
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  };

  const handleSaveGauge = async (data: Partial<Gauge>) => {
    try {
      if (editingGauge) await axios.put(`/api/gauges/${editingGauge.gauge_id}`, data);
      else await axios.post('/api/gauges', data);
      setEditingGauge(null); setShowAddForm(false); fetchGauges();
    } catch (e) { console.error(e); }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this gauge?')) return;
    try { await axios.delete(`/api/gauges/${id}`); fetchGauges(); } catch (e) { console.error(e); }
  };

  const getStatusColor = (s: string) => STATUS_COLOR[s] ?? 'bg-gray-100 text-gray-800';

  if (loading) return (
    <div className="flex items-center justify-center h-64">
      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600" />
    </div>
  );

  return (
    <div className="px-4 py-6 sm:px-0">
      <div className="bg-white shadow rounded-xl">
        <div className="px-5 py-4 border-b flex justify-between items-center">
          <h1 className="text-xl font-bold text-gray-900">Gauges</h1>
          {canEdit && (
            <button onClick={() => { setShowAddForm(true); setEditingGauge(null); }}
              className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-semibold">
              + Add Gauge
            </button>
          )}
        </div>

        <ul className="divide-y divide-gray-100">
          {gauges.map(gauge => (
            <li key={gauge.gauge_id} className="px-5 py-4 hover:bg-gray-50 transition-colors">
              <div className="flex items-center gap-4">
                {/* Identity */}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-bold text-gray-900">{gauge.gauge_id}</p>
                    <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${getStatusColor(gauge.status)}`}>
                      {gauge.status?.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-sm text-gray-500 mt-0.5">{gauge.gauge_type}</p>
                  {gauge.location && <p className="text-xs text-gray-400">{gauge.location}</p>}
                </div>

                {/* Capacity */}
                <div className="text-right hidden sm:block flex-shrink-0">
                  <p className="text-sm font-semibold text-gray-900">
                    {gauge.produced_quantity?.toFixed(0)} / {gauge.max_capacity?.toFixed(0)}
                  </p>
                  <p className="text-xs text-gray-500">{gauge.capacity_percentage?.toFixed(1)}% used</p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Next cal: {gauge.next_calibration_date ? new Date(gauge.next_calibration_date).toLocaleDateString() : 'N/A'}
                  </p>
                </div>

                {/* Actions */}
                {canEdit && (
                  <div className="flex items-center gap-3 flex-shrink-0">
                    <button onClick={() => setAllocatingGauge(gauge)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-purple-600 hover:bg-purple-700 rounded-lg transition-colors">
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                      </svg>
                      Allocate
                    </button>
                    <button onClick={() => { setEditingGauge(gauge); setShowAddForm(true); }}
                      className="text-blue-600 hover:text-blue-800 text-sm font-medium">Edit</button>
                    <button onClick={() => handleDelete(gauge.gauge_id)}
                      className="text-red-500 hover:text-red-700 text-sm font-medium">Delete</button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>

        {gauges.length === 0 && (
          <div className="text-center py-16">
            <p className="text-gray-400 text-sm">No gauges found. Upload an Excel file to get started.</p>
          </div>
        )}
      </div>

      {(showAddForm || editingGauge) && (
        <GaugeForm gauge={editingGauge}
          onSave={handleSaveGauge}
          onCancel={() => { setShowAddForm(false); setEditingGauge(null); }} />
      )}

      {allocatingGauge && (
        <AllocateModal gauge={allocatingGauge} onClose={() => setAllocatingGauge(null)} />
      )}
    </div>
  );
};

export default Gauges;

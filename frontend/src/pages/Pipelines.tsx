import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';

interface Pipeline {
  pipeline_id: number;
  pipeline_name: string;
  cell_name: string;
  description: string;
  active_gauges: number;
  created_at: string;
}

interface Allocation {
  allocation_id: number;
  gauge_id: string;
  pipeline_id: number;
  gauge_type: string;
  status: string;
  capacity_percentage: number;
  remaining_capacity: number;
  max_capacity: number;
  produced_quantity: number;
  next_calibration_date: string;
  allocation_pct: number;
  effective_from: string;
}

const STATUS_COLOR: Record<string, string> = {
  safe: 'bg-green-100 text-green-800 border-green-200',
  near_limit: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  calibration_required: 'bg-orange-100 text-orange-800 border-orange-200',
  overdue: 'bg-red-100 text-red-800 border-red-200',
};

// ── Pipeline Form Modal ────────────────────────────────────────────────────────
interface PipelineFormProps {
  pipeline: Pipeline | null;
  onSave: (data: Partial<Pipeline>) => void;
  onCancel: () => void;
}

const PipelineForm: React.FC<PipelineFormProps> = ({ pipeline, onSave, onCancel }) => {
  const [form, setForm] = useState({
    pipeline_name: pipeline?.pipeline_name || '',
    cell_name: pipeline?.cell_name || '',
    description: pipeline?.description || '',
  });

  return createPortal(
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center" style={{ zIndex: 9999 }}>
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-md mx-4 p-6">
        <h3 className="text-lg font-bold text-gray-900 mb-5">
          {pipeline ? 'Edit Pipeline' : 'Add Pipeline'}
        </h3>
        <form onSubmit={(e) => { e.preventDefault(); onSave(form); }} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Pipeline Name *</label>
            <input
              type="text" required autoFocus
              className="block w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={form.pipeline_name}
              onChange={e => setForm({ ...form, pipeline_name: e.target.value })}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Cell Name</label>
            <input
              type="text"
              className="block w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={form.cell_name}
              onChange={e => setForm({ ...form, cell_name: e.target.value })}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
            <textarea
              rows={2}
              className="block w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={form.description}
              onChange={e => setForm({ ...form, description: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={onCancel}
              className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200">
              Cancel
            </button>
            <button type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700">
              {pipeline ? 'Update' : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};

// ── Main Page ──────────────────────────────────────────────────────────────────
const Pipelines: React.FC = () => {
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingPipeline, setEditingPipeline] = useState<Pipeline | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedPipeline, setSelectedPipeline] = useState<Pipeline | null>(null);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [loadingAlloc, setLoadingAlloc] = useState(false);
  const { user } = useAuth();

  const canEdit = user?.role === 'admin' || user?.role === 'operator';

  // ── fetch pipelines, then auto-select first ──
  const fetchPipelines = useCallback(async (keepSelected?: Pipeline | null) => {
    try {
      const res = await axios.get('/api/pipelines');
      const data: Pipeline[] = res.data.data;
      setPipelines(data);

      // auto-select: keep current selection if still exists, else pick first
      const target = keepSelected
        ? data.find(p => p.pipeline_id === keepSelected.pipeline_id) ?? data[0]
        : data[0];

      if (target) {
        setSelectedPipeline(target);
        fetchAllocations(target);
      }
    } catch (e) {
      console.error('Failed to fetch pipelines', e);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchAllocations = async (pipeline: Pipeline) => {
    setSelectedPipeline(pipeline);
    setLoadingAlloc(true);
    try {
      const res = await axios.get(`/api/pipelines/${pipeline.pipeline_id}/allocations`);
      setAllocations(res.data.data);
    } catch (e) {
      console.error('Failed to fetch allocations', e);
    } finally {
      setLoadingAlloc(false);
    }
  };

  // Refresh when tab regains focus (picks up allocations made from Gauges page)
  useEffect(() => {
    fetchPipelines();
    const onFocus = () => fetchPipelines(selectedPipeline);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  // Re-fetch allocations whenever selectedPipeline changes
  useEffect(() => {
    if (selectedPipeline) fetchAllocations(selectedPipeline);
  }, [selectedPipeline?.pipeline_id]);

  const handleSave = async (data: Partial<Pipeline>) => {
    try {
      if (editingPipeline) {
        await axios.put(`/api/pipelines/${editingPipeline.pipeline_id}`, data);
      } else {
        await axios.post('/api/pipelines', data);
      }
      setEditingPipeline(null);
      setShowAddForm(false);
      fetchPipelines(selectedPipeline);
    } catch (e) {
      console.error('Failed to save pipeline', e);
    }
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm('Delete this pipeline? All allocations will also be removed.')) return;
    try {
      await axios.delete(`/api/pipelines/${id}`);
      const next = selectedPipeline?.pipeline_id === id ? null : selectedPipeline;
      fetchPipelines(next);
    } catch (e) {
      console.error('Failed to delete pipeline', e);
    }
  };

  const handleRemoveAllocation = async (allocId: number) => {
    try {
      await axios.delete(`/api/allocations/${allocId}`);
      if (selectedPipeline) {
        fetchAllocations(selectedPipeline);
        fetchPipelines(selectedPipeline);
      }
    } catch (e) {
      console.error('Failed to remove allocation', e);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600" />
      </div>
    );
  }

  return (
    <div className="px-4 py-6 sm:px-0">
      <div className="flex gap-6" style={{ minHeight: '70vh' }}>

        {/* ── LEFT: Pipeline list ── */}
        <div className="w-72 flex-shrink-0 bg-white shadow rounded-xl flex flex-col">
          <div className="px-4 py-3 border-b flex items-center justify-between">
            <h2 className="text-base font-bold text-gray-900">Pipelines</h2>
            {canEdit && (
              <button
                onClick={() => { setShowAddForm(true); setEditingPipeline(null); }}
                className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded-lg text-xs font-semibold"
              >
                + Add
              </button>
            )}
          </div>

          {pipelines.length === 0 ? (
            <p className="text-gray-400 text-sm text-center py-10">No pipelines yet.</p>
          ) : (
            <ul className="flex-1 overflow-y-auto divide-y divide-gray-100">
              {pipelines.map(p => (
                <li
                  key={p.pipeline_id}
                  onClick={() => fetchAllocations(p)}
                  className={`px-4 py-3 cursor-pointer hover:bg-gray-50 transition-colors ${
                    selectedPipeline?.pipeline_id === p.pipeline_id
                      ? 'bg-blue-50 border-l-4 border-blue-500'
                      : 'border-l-4 border-transparent'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-gray-900 truncate">{p.pipeline_name}</p>
                      {p.cell_name && (
                        <p className="text-xs text-gray-500 mt-0.5">Cell: {p.cell_name}</p>
                      )}
                      {p.description && (
                        <p className="text-xs text-gray-400 mt-0.5 truncate">{p.description}</p>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1 flex-shrink-0">
                      <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-semibold whitespace-nowrap">
                        {p.active_gauges} gauge{p.active_gauges !== 1 ? 's' : ''}
                      </span>
                      {canEdit && (
                        <div className="flex gap-2" onClick={e => e.stopPropagation()}>
                          <button
                            onClick={() => { setEditingPipeline(p); setShowAddForm(true); }}
                            className="text-blue-500 hover:text-blue-700 text-xs font-medium"
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => handleDelete(p.pipeline_id)}
                            className="text-red-500 hover:text-red-700 text-xs font-medium"
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* ── RIGHT: Allocated gauges ── */}
        <div className="flex-1 bg-white shadow rounded-xl flex flex-col min-w-0">
          <div className="px-5 py-3 border-b flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                {selectedPipeline ? selectedPipeline.pipeline_name : 'Select a pipeline'}
              </h2>
              {selectedPipeline?.cell_name && (
                <p className="text-xs text-gray-500 mt-0.5">Cell: {selectedPipeline.cell_name}</p>
              )}
            </div>
            {selectedPipeline && (
              <span className="text-xs bg-gray-100 text-gray-600 px-3 py-1 rounded-full font-medium">
                {allocations.length} gauge{allocations.length !== 1 ? 's' : ''} allocated
              </span>
            )}
          </div>

          {!selectedPipeline ? (
            <div className="flex-1 flex items-center justify-center">
              <p className="text-gray-400 text-sm">← Select a pipeline to see its gauges</p>
            </div>
          ) : loadingAlloc ? (
            <div className="flex-1 flex items-center justify-center">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
            </div>
          ) : allocations.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 py-16">
              <svg className="w-12 h-12 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              <p className="text-gray-400 text-sm font-medium">No gauges allocated to this pipeline</p>
              <p className="text-gray-300 text-xs">Go to Gauges → click Allocate to assign gauges here</p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-4">
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                {allocations.map(a => {
                  const pct = a.capacity_percentage ?? 0;
                  const barColor = pct >= 90 ? 'bg-red-500' : pct >= 80 ? 'bg-orange-400' : pct >= 60 ? 'bg-yellow-400' : 'bg-green-500';

                  return (
                    <div key={a.allocation_id}
                      className={`border rounded-xl p-4 hover:shadow-md transition-shadow ${
                        STATUS_COLOR[a.status] ?? 'border-gray-200'
                      }`}
                    >
                      {/* Header row */}
                      <div className="flex items-start justify-between mb-3">
                        <div>
                          <p className="text-sm font-bold text-gray-900">{a.gauge_id}</p>
                          <p className="text-xs text-gray-600 mt-0.5">{a.gauge_type}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={`text-xs px-2 py-0.5 rounded-full font-semibold border ${STATUS_COLOR[a.status] ?? 'bg-gray-100 text-gray-700 border-gray-200'}`}>
                            {a.status?.replace(/_/g, ' ') ?? 'unknown'}
                          </span>
                          {canEdit && (
                            <button
                              onClick={() => handleRemoveAllocation(a.allocation_id)}
                              className="text-red-400 hover:text-red-600 text-xs font-semibold ml-1"
                              title="Remove from pipeline"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Capacity bar */}
                      <div className="mb-2">
                        <div className="flex justify-between text-xs text-gray-500 mb-1">
                          <span>Capacity used</span>
                          <span className="font-semibold text-gray-700">{pct.toFixed(1)}%</span>
                        </div>
                        <div className="w-full bg-gray-200 rounded-full h-2">
                          <div
                            className={`h-2 rounded-full transition-all ${barColor}`}
                            style={{ width: `${Math.min(pct, 100)}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-xs text-gray-400 mt-1">
                          <span>{a.produced_quantity?.toFixed(0)} produced</span>
                          <span>{a.max_capacity?.toFixed(0)} max</span>
                        </div>
                      </div>

                      {/* Footer row */}
                      <div className="flex items-center justify-between mt-3 pt-2 border-t border-current border-opacity-20">
                        <div className="text-xs text-gray-500">
                          <span className="font-medium">Allocation:</span> {a.allocation_pct}%
                        </div>
                        <div className="text-xs text-gray-500">
                          <span className="font-medium">Next cal:</span>{' '}
                          {a.next_calibration_date
                            ? new Date(a.next_calibration_date).toLocaleDateString()
                            : 'N/A'}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {showAddForm && (
        <PipelineForm
          pipeline={editingPipeline}
          onSave={handleSave}
          onCancel={() => { setShowAddForm(false); setEditingPipeline(null); }}
        />
      )}
    </div>
  );
};

export default Pipelines;

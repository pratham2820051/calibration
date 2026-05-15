// Tab Switching Logic (overridden at bottom with data loading)
function switchTab(tabName) {}

// Chart.js Initialization
let efficiencyChart;
function initChart(data) {
    const ctx = document.getElementById('efficiencyChart').getContext('2d');
    if (efficiencyChart) efficiencyChart.destroy();
    
    efficiencyChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: data.map(d => d.gauge_id),
            datasets: [
                { label: 'Planned', data: data.map(d => d.production_plan), backgroundColor: '#64748b' },
                { label: 'Actual', data: data.map(d => d.actual_production), backgroundColor: '#38bdf8' }
            ]
        },
        options: { responsive: true, plugins: { legend: { labels: { color: '#f8fafc' } } } }
    });
}

// "Why?" Button - Opening the Modal
let activeLogId = null;
function openVarianceModal(gaugeId, logId, variance) {
    activeLogId = logId;
    document.getElementById('variance-info').innerText = `Analyzing ${variance} unit gap for ${gaugeId}`;
    document.getElementById('variance-modal').style.display = 'flex';
}

async function saveVariance() {
    const reason = document.getElementById('reason-code').value;
    const notes = document.getElementById('variance-notes').value;
    
    await fetch(`/api/gauges/any/monthly-log/${activeLogId}/variance`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ variance_reason: `${reason}: ${notes}`, resolution_status: 'logged' })
    });
    
    document.getElementById('variance-modal').style.display = 'none';
    loadEfficiencyData(); // Refresh table
}

// ─── UPLOAD / IMPORT FUNCTIONS ────────────────────────────────────────────────
// Ported from: backup/app.js (setupFileUpload, handleFileSelect, uploadFile)

function openUploadModal() {
    document.getElementById('uploadModal').style.display = 'flex';
    setupFileUpload();
}

function closeUploadModal() {
    document.getElementById('uploadModal').style.display = 'none';
    document.getElementById('fileInput').value = '';
    document.getElementById('uploadOptions').style.display = 'none';
    document.getElementById('importResults').style.display = 'none';
    const selFile = document.getElementById('selectedFileName');
    if (selFile) selFile.style.display = 'none';
}

let fileUploadInitialized = false;
function setupFileUpload() {
    if (fileUploadInitialized) return;
    fileUploadInitialized = true;

    const fileUpload = document.getElementById('fileUpload');
    const fileInput = document.getElementById('fileInput');

    fileUpload.addEventListener('dragover', (e) => {
        e.preventDefault();
        fileUpload.classList.add('dragover');
    });

    fileUpload.addEventListener('dragleave', () => {
        fileUpload.classList.remove('dragover');
    });

    fileUpload.addEventListener('drop', (e) => {
        e.preventDefault();
        fileUpload.classList.remove('dragover');
        if (e.dataTransfer.files.length > 0) {
            fileInput.files = e.dataTransfer.files;
            handleFileSelect();
        }
    });

    fileUpload.addEventListener('click', (e) => {
        if (e.target.tagName !== 'BUTTON') fileInput.click();
    });

    fileInput.addEventListener('change', handleFileSelect);
}

function handleFileSelect() {
    const fileInput = document.getElementById('fileInput');
    const uploadOptions = document.getElementById('uploadOptions');
    const selectedFileName = document.getElementById('selectedFileName');

    if (fileInput.files.length > 0) {
        const file = fileInput.files[0];
        const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
        selectedFileName.innerHTML = `📄 <strong>${file.name}</strong> (${sizeMB} MB)`;
        selectedFileName.style.display = 'flex';
        uploadOptions.style.display = 'block';
        document.getElementById('importResults').style.display = 'none';
    }
}

async function uploadFile() {
    const fileInput = document.getElementById('fileInput');
    const replaceExisting = document.getElementById('replaceExisting').checked;
    const skipDuplicates = document.getElementById('skipDuplicates').checked;

    if (!fileInput.files.length) {
        showNotification('Please select a file first', 'error');
        return;
    }

    const formData = new FormData();
    formData.append('file', fileInput.files[0]);
    formData.append('replace_existing', replaceExisting);
    formData.append('skip_duplicates', skipDuplicates);
    formData.append('imported_by', 'Web Interface');

    showNotification('Importing data...', 'info');

    try {
        const response = await fetch('/api/upload/import', {
            method: 'POST',
            body: formData
        });

        const result = await response.json();
        const resultsDiv = document.getElementById('importResults');

        if (result.success) {
            const d = result.data;
            resultsDiv.className = 'success';
            resultsDiv.innerHTML = `
                <strong>✅ Import Complete</strong>
                <div class="import-stat"><span>Total Rows</span><span>${d.total_rows}</span></div>
                <div class="import-stat"><span>Inserted</span><span style="color:#4CAF50">${d.inserted}</span></div>
                <div class="import-stat"><span>Updated</span><span style="color:#FF9800">${d.updated}</span></div>
                <div class="import-stat"><span>Skipped</span><span>${d.skipped}</span></div>
                <div class="import-stat"><span>Alerts Generated</span><span style="color:#f44336">${d.alerts_generated}</span></div>
                ${d.errors.length > 0 ? `<details style="margin-top:0.5rem"><summary style="cursor:pointer;opacity:0.7">${d.errors.length} error(s)</summary><ul style="margin-top:0.5rem;padding-left:1.2rem;font-size:0.8rem;opacity:0.7">${d.errors.map(e => `<li>${e}</li>`).join('')}</ul></details>` : ''}
            `;
            resultsDiv.style.display = 'block';
            showNotification(`Import: ${d.inserted} inserted, ${d.updated} updated`, 'success');
        } else {
            resultsDiv.className = 'error';
            resultsDiv.innerHTML = `<strong>❌ Import Failed</strong><p>${result.error}</p>`;
            resultsDiv.style.display = 'block';
            showNotification(`Import failed: ${result.error}`, 'error');
        }
    } catch (error) {
        console.error('Upload error:', error);
        showNotification('Upload failed: ' + error.message, 'error');
    }
}

async function downloadExcel() {
    try {
        showNotification('Generating Excel file...', 'info');
        const response = await fetch('/api/export/excel');
        if (response.ok) {
            const blob = await response.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `gauge-profiles-${new Date().toISOString().split('T')[0]}.xlsx`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.URL.revokeObjectURL(url);
            showNotification('Excel file downloaded', 'success');
        } else {
            showNotification('Failed to generate Excel file', 'error');
        }
    } catch (error) {
        console.error('Export error:', error);
        showNotification('Export failed', 'error');
    }
}

// ─── NOTIFICATION SYSTEM ──────────────────────────────────────────────────────
// Ported from: backup/app.js (showNotification)
function showNotification(message, type = 'info') {
    const notification = document.createElement('div');
    notification.className = `toast-notification ${type}`;
    notification.textContent = message;
    document.body.appendChild(notification);

    requestAnimationFrame(() => {
        notification.classList.add('show');
    });

    setTimeout(() => {
        notification.classList.remove('show');
        setTimeout(() => {
            if (notification.parentNode) document.body.removeChild(notification);
        }, 350);
    }, 4000);
}

// ─── MODAL CLOSE ON BACKDROP CLICK ────────────────────────────────────────────
window.addEventListener('click', (event) => {
    if (event.target.id === 'uploadModal') closeUploadModal();
    if (event.target.id === 'variance-modal') {
        document.getElementById('variance-modal').style.display = 'none';
    }
});

// ─── DATA LOADING ─────────────────────────────────────────────────────────────

function statusBadge(status) {
    const map = {
        safe: ['safe', 'Safe'],
        near_limit: ['near', 'Near Limit'],
        calibration_required: ['warn', 'Cal. Required'],
        overdue: ['over', 'Overdue']
    };
    const [cls, label] = map[status] || ['safe', status];
    return `<span class="badge badge-${cls}">${label}</span>`;
}

async function loadAllocationData() {
    const tbody = document.getElementById('allocation-body');
    try {
        const res = await fetch('/api/gauges');
        const json = await res.json();
        const gauges = json.data || [];

        if (!gauges.length) {
            tbody.innerHTML = `<tr><td colspan="4" class="empty-state">No gauges yet — import an Excel file to get started.</td></tr>`;
            return;
        }

        tbody.innerHTML = gauges.map(g => {
            const load = g.capacity_percentage != null ? g.capacity_percentage.toFixed(1) + '%' : '—';
            return `<tr>
                <td><strong>${g.gauge_id}</strong><br><small style="opacity:0.5">${g.gauge_type || ''}</small></td>
                <td>${g.location || '—'}</td>
                <td>
                    <div style="display:flex;align-items:center;gap:0.75rem">
                        <div style="flex:1;height:6px;background:rgba(255,255,255,0.1);border-radius:3px;overflow:hidden">
                            <div style="width:${Math.min(g.capacity_percentage||0,100)}%;height:100%;background:${(g.capacity_percentage||0)>=90?'#ef5350':(g.capacity_percentage||0)>=80?'#ffa726':'#00AEEF'};border-radius:3px"></div>
                        </div>
                        <span style="font-size:0.85rem;white-space:nowrap">${load}</span>
                    </div>
                </td>
                <td>${statusBadge(g.status)}</td>
            </tr>`;
        }).join('');
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="4" style="color:#ef5350;padding:1rem">Failed to load data: ${err.message}</td></tr>`;
    }
}

async function loadEfficiencyData() {
    const tbody = document.getElementById('variance-body');
    try {
        const res = await fetch('/api/gauges');
        const json = await res.json();
        const gauges = json.data || [];

        // Build chart
        initChart(gauges.map(g => ({
            gauge_id: g.gauge_id,
            production_plan: g.max_capacity || 0,
            actual_production: g.produced_quantity || 0
        })));

        if (!gauges.length) {
            tbody.innerHTML = `<tr><td colspan="5" class="empty-state">No data yet.</td></tr>`;
            return;
        }

        tbody.innerHTML = gauges.map(g => {
            const plan = g.max_capacity || 0;
            const actual = g.produced_quantity || 0;
            const variance = actual - plan;
            const varColor = variance >= 0 ? '#66bb6a' : '#ef5350';
            return `<tr>
                <td>${g.gauge_id}</td>
                <td>${plan.toLocaleString()}</td>
                <td>${actual.toLocaleString()}</td>
                <td style="color:${varColor}">${variance >= 0 ? '+' : ''}${variance.toLocaleString()}</td>
                <td><button onclick="openVarianceModal('${g.gauge_id}', null, ${Math.abs(variance)})" style="padding:0.3rem 0.7rem;border:1px solid rgba(255,255,255,0.15);border-radius:6px;background:rgba(255,255,255,0.06);color:#e0e0e0;cursor:pointer;font-size:0.8rem">Why?</button></td>
            </tr>`;
        }).join('');
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="5" style="color:#ef5350;padding:1rem">Failed to load: ${err.message}</td></tr>`;
    }
}

async function loadForecastData() {
    const container = document.getElementById('forecast-insights');
    try {
        const res = await fetch('/api/gauges');
        const json = await res.json();
        const gauges = json.data || [];

        if (!gauges.length) {
            container.innerHTML = `<div class="empty-state">No gauges to forecast. Import data first.</div>`;
            return;
        }

        container.innerHTML = gauges.map(g => {
            const months = g.estimated_months_to_exhaustion;
            const cls = months === 0 ? 'critical' : months <= 2 ? 'warning' : 'ok';
            const label = months === null ? 'N/A' : months === 0 ? 'Exhausted' : `${months} month${months !== 1 ? 's' : ''}`;
            return `<div class="forecast-card ${cls}">
                <div class="gauge-id">${g.gauge_id}</div>
                <div class="expiry">Next cal: ${g.next_calibration_date || '—'}</div>
                <div class="days-left">${label}</div>
                <div style="font-size:0.75rem;opacity:0.5;margin-top:0.25rem">until exhaustion</div>
                ${statusBadge(g.status)}
            </div>`;
        }).join('');
    } catch (err) {
        container.innerHTML = `<div style="color:#ef5350">Failed to load: ${err.message}</div>`;
    }
}

async function loadAlertsData() {
    const container = document.getElementById('alerts-list');
    try {
        const res = await fetch('/api/alerts');
        const json = await res.json();
        const alerts = json.data || [];

        if (!alerts.length) {
            container.innerHTML = `<div class="empty-state">No alerts — system is healthy.</div>`;
            return;
        }

        container.innerHTML = alerts.map(a => `
            <div class="alert-item ${a.severity}" style="display:flex;justify-content:space-between;align-items:flex-start">
                <div>
                    <div style="font-weight:600;margin-bottom:0.2rem">${a.message}</div>
                    <div class="alert-meta">${a.gauge_id} · ${a.type} · ${new Date(a.created_at).toLocaleString()}</div>
                </div>
                ${!a.acknowledged
                    ? `<button onclick="acknowledgeAlert('${a.alert_id}', this)" style="flex-shrink:0;margin-left:1rem;padding:0.3rem 0.8rem;border:1px solid rgba(255,255,255,0.15);border-radius:6px;background:rgba(255,255,255,0.06);color:#e0e0e0;cursor:pointer;font-size:0.8rem">Ack</button>`
                    : `<span style="flex-shrink:0;margin-left:1rem;font-size:0.75rem;opacity:0.4">Acknowledged</span>`}
            </div>
        `).join('');
    } catch (err) {
        container.innerHTML = `<div style="color:#ef5350">Failed to load: ${err.message}</div>`;
    }
}

async function acknowledgeAlert(alertId, btn) {
    try {
        await fetch(`/api/alerts/${alertId}/acknowledge`, { method: 'PUT' });
        btn.replaceWith(Object.assign(document.createElement('span'), {
            style: 'flex-shrink:0;margin-left:1rem;font-size:0.75rem;opacity:0.4',
            textContent: 'Acknowledged'
        }));
    } catch (err) {
        showNotification('Failed to acknowledge alert', 'error');
    }
}

// ─── INIT ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    loadAllocationData();

    // Reload data after a successful import
    const origClose = window.closeUploadModal;
    window.closeUploadModal = function() {
        origClose && origClose();
        loadAllocationData();
    };
});

// Override switchTab to load data per tab
const _origSwitchTab = window.switchTab;
window.switchTab = function(tabName) {
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.nav-tabs li').forEach(l => l.classList.remove('active'));
    document.getElementById(`${tabName}-tab`).classList.add('active');
    event.currentTarget.classList.add('active');

    if (tabName === 'efficiency') loadEfficiencyData();
    if (tabName === 'forecast')   loadForecastData();
    if (tabName === 'alerts')     loadAlertsData();
};
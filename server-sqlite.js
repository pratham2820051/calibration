// Server using better-sqlite3 instead of PostgreSQL (local dev)
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const multer = require('multer');
const Database = require('better-sqlite3');
const { v4: uuidv4 } = require('uuid');
const WebSocket = require('ws');
const crypto = require('crypto');
const XLSX = require('xlsx');

// ─── DB SETUP ─────────────────────────────────────────────────────────────────
const db = new Database(process.env.DATABASE_PATH || './capacity_system.db');
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS gauge_profiles (
    gauge_id TEXT PRIMARY KEY,
    gauge_type TEXT,
    calibration_frequency INTEGER,
    last_calibration_date TEXT,
    monthly_usage REAL DEFAULT 0,
    produced_quantity REAL,
    max_capacity REAL,
    remaining_capacity REAL,
    capacity_percentage REAL,
    status TEXT,
    next_calibration_date TEXT,
    estimated_months_to_exhaustion REAL,
    needs_immediate_attention INTEGER DEFAULT 0,
    location TEXT,
    notes TEXT,
    last_modified_by TEXT,
    created_at TEXT,
    updated_at TEXT
  );
  CREATE TABLE IF NOT EXISTS alerts (
    alert_id TEXT PRIMARY KEY,
    gauge_id TEXT REFERENCES gauge_profiles(gauge_id) ON DELETE CASCADE,
    type TEXT,
    severity TEXT,
    message TEXT,
    acknowledged INTEGER DEFAULT 0,
    created_at TEXT
  );
  CREATE TABLE IF NOT EXISTS pipelines (
    pipeline_id INTEGER PRIMARY KEY AUTOINCREMENT,
    pipeline_name TEXT NOT NULL,
    cell_name TEXT,
    description TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS gauge_pipeline_allocation (
    allocation_id INTEGER PRIMARY KEY AUTOINCREMENT,
    gauge_id TEXT REFERENCES gauge_profiles(gauge_id) ON DELETE CASCADE,
    pipeline_id INTEGER REFERENCES pipelines(pipeline_id) ON DELETE CASCADE,
    allocation_pct REAL DEFAULT 100,
    effective_from TEXT DEFAULT (date('now')),
    effective_to TEXT,
    is_active INTEGER DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS gauge_monthly_log (
    log_id INTEGER PRIMARY KEY AUTOINCREMENT,
    gauge_id TEXT REFERENCES gauge_profiles(gauge_id) ON DELETE CASCADE,
    pipeline_id INTEGER REFERENCES pipelines(pipeline_id) ON DELETE CASCADE,
    year_month TEXT NOT NULL,
    production_plan REAL,
    actual_production REAL,
    variance_reason TEXT,
    resolution_status TEXT,
    utilisation_pct REAL,
    life_consumed_pct REAL,
    logged_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS ml_forecasts (
    forecast_id INTEGER PRIMARY KEY AUTOINCREMENT,
    gauge_id TEXT REFERENCES gauge_profiles(gauge_id) ON DELETE CASCADE,
    forecast_month TEXT,
    predicted_utilisation_pct REAL,
    predicted_life_consumed_pct REAL,
    predicted_expiry_date TEXT,
    confidence_score REAL,
    model_version TEXT,
    generated_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS email_recipients (
    email TEXT PRIMARY KEY
  );
  CREATE TABLE IF NOT EXISTS audit_log (
    audit_id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL DEFAULT 'gauge',
    entity_id TEXT,
    action TEXT NOT NULL,
    changed_by TEXT DEFAULT 'system',
    old_values TEXT,
    new_values TEXT,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );
`);

// ─── AUDIT HELPER ─────────────────────────────────────────────────────────────
function writeAudit({ entity_type = 'gauge', entity_id, action, changed_by = 'system', old_values = null, new_values = null, notes = '' }) {
  try {
    db.prepare(`INSERT INTO audit_log (audit_id, entity_type, entity_id, action, changed_by, old_values, new_values, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`)
      .run(uuidv4(), entity_type, entity_id || '', action,
        changed_by,
        old_values ? JSON.stringify(old_values) : null,
        new_values ? JSON.stringify(new_values) : null,
        notes);
  } catch (e) { console.error('Audit write error:', e.message); }
}

// Seed default pipelines
const pipelineCount = db.prepare('SELECT COUNT(*) as cnt FROM pipelines').get();
if (pipelineCount.cnt === 0) {
  db.prepare("INSERT INTO pipelines (pipeline_name, cell_name) VALUES (?,?),(?,?),(?,?)").run(
    'Alpha Line','Cell A','Beta Line','Cell A','Gamma Line','Cell B'
  );
}

// ─── AUTH ─────────────────────────────────────────────────────────────────────
const activeSessions = new Map();
function generateToken() { return crypto.randomBytes(32).toString('hex'); }
const DEFAULT_USERS = [
  { user_id: 'admin', username: 'admin', password: 'admin123', role: 'admin', email: 'admin@system.local', first_name: 'System', last_name: 'Administrator' }
];

// ─── APP ──────────────────────────────────────────────────────────────────────
const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// ─── HELPERS ──────────────────────────────────────────────────────────────────
function calcGaugeFields(row) {
  const calibFreq = parseInt(row['Calibration frequency (months)'] || row.calibration_frequency || 12);
  const lastCalStr = row['Last calibration date'] || row.last_calibration_date || '';
  const monthlyUsage = parseFloat(row['Monthly usage'] || row.monthly_usage || 0);
  const producedQty = parseFloat(row['Produced quantity'] || row.produced_quantity || 0);
  const maxCapacity = parseFloat(row['Maximum capacity'] || row.max_capacity || 1);

  let nextCalDate = '';
  if (lastCalStr) {
    const lastCal = new Date(lastCalStr);
    if (!isNaN(lastCal.getTime())) {
      const next = new Date(lastCal);
      next.setMonth(next.getMonth() + calibFreq);
      nextCalDate = next.toISOString().split('T')[0];
    }
  }
  const remaining = maxCapacity > 0 ? Math.max(0, maxCapacity - producedQty) : 0;
  const capacityPct = maxCapacity > 0 ? (producedQty / maxCapacity) * 100 : 0;
  let estimatedMonthsToExhaustion = null;
  if (monthlyUsage > 0 && remaining > 0) estimatedMonthsToExhaustion = Math.floor(remaining / monthlyUsage);
  else if (remaining <= 0) estimatedMonthsToExhaustion = 0;

  const today = new Date();
  const daysUntilCal = nextCalDate ? Math.ceil((new Date(nextCalDate) - today) / 86400000) : 999;
  let status = 'safe';
  if (remaining <= 0 || daysUntilCal < 0) status = 'overdue';
  else if (daysUntilCal <= 30 || capacityPct >= 90) status = 'calibration_required';
  else if (capacityPct >= 80) status = 'near_limit';

  return { calibFreq, lastCalStr, monthlyUsage, producedQty, maxCapacity, remaining, capacityPct, nextCalDate, status, daysUntilCal, estimatedMonthsToExhaustion, needsImmediateAttention: status === 'overdue' || status === 'calibration_required' };
}

const HEADER_ALIASES = {
  gauge_id: ['Gauge ID','gauge_id','GaugeID'],
  gauge_type: ['Gauge Type','gauge_type','Type'],
  calibration_frequency: ['Calibration frequency (months)','calibration_frequency','Calibration Interval (Months)'],
  last_calibration_date: ['Last calibration date','last_calibration_date','Last Calibration Date'],
  monthly_usage: ['Monthly usage','monthly_usage','Monthly Usage'],
  produced_quantity: ['Produced quantity','produced_quantity','Produced Quantity'],
  max_capacity: ['Maximum capacity','max_capacity','Max Capacity'],
  last_modified_by: ['Last modified by','last_modified_by'],
  location: ['Location','location','Site']
};

function normalizeHeaders(row) {
  const n = {};
  for (const [canonical, aliases] of Object.entries(HEADER_ALIASES)) {
    for (const alias of aliases) {
      if (row[alias] !== undefined && row[alias] !== null) { n[canonical] = row[alias]; break; }
    }
  }
  return n;
}

function parseExcelDate(v) {
  if (typeof v === 'number') return new Date((v - 25569) * 86400 * 1000).toISOString().split('T')[0];
  if (typeof v === 'string' && v.trim()) { const d = new Date(v); if (!isNaN(d.getTime())) return d.toISOString().split('T')[0]; }
  return null;
}

function generateImportAlerts(profile, f) {
  const alerts = []; const now = new Date().toISOString();
  if (f.remaining <= 0) alerts.push({ alert_id: uuidv4(), gauge_id: profile.gauge_id, type: 'capacity_exceeded', severity: 'high', message: `Gauge ${profile.gauge_id} exceeded max capacity`, created_at: now });
  else if (f.capacityPct >= 80) alerts.push({ alert_id: uuidv4(), gauge_id: profile.gauge_id, type: 'capacity_warning', severity: 'medium', message: `Gauge ${profile.gauge_id} at ${f.capacityPct.toFixed(1)}% capacity`, created_at: now });
  if (f.daysUntilCal < 0) alerts.push({ alert_id: uuidv4(), gauge_id: profile.gauge_id, type: 'calibration_overdue', severity: 'high', message: `Gauge ${profile.gauge_id} calibration ${Math.abs(f.daysUntilCal)} days overdue`, created_at: now });
  else if (f.daysUntilCal <= 30) alerts.push({ alert_id: uuidv4(), gauge_id: profile.gauge_id, type: 'calibration_due_soon', severity: 'medium', message: `Gauge ${profile.gauge_id} calibration due in ${f.daysUntilCal} day(s)`, created_at: now });
  return alerts;
}

// ─── ROUTES ───────────────────────────────────────────────────────────────────

app.get('/health', (req, res) => res.json({ status: 'OK', timestamp: new Date().toISOString() }));

// Auth
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  const user = DEFAULT_USERS.find(u => u.username === username && u.password === password);
  if (!user) return res.status(401).json({ success: false, error: 'Invalid credentials' });
  const token = generateToken();
  activeSessions.set(token, user);
  const { password: _, ...safeUser } = user;
  res.json({ success: true, data: { token, user: safeUser } });
});

app.get('/api/auth/me', (req, res) => {
  const token = (req.headers['authorization'] || '').split(' ')[1];
  if (!token || !activeSessions.has(token)) return res.status(401).json({ success: false, error: 'Unauthorized' });
  const { password: _, ...safeUser } = activeSessions.get(token);
  res.json({ success: true, data: safeUser });
});

app.post('/api/auth/logout', (req, res) => {
  const token = (req.headers['authorization'] || '').split(' ')[1];
  if (token) activeSessions.delete(token);
  res.json({ success: true });
});

// Gauges
app.get('/api/gauges', (req, res) => {
  try {
    const rows = db.prepare('SELECT * FROM gauge_profiles ORDER BY created_at DESC').all();
    res.json({ success: true, data: rows });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.post('/api/gauges', (req, res) => {
  const now = new Date().toISOString();
  const f = calcGaugeFields(req.body);
  const profile = {
    gauge_id: req.body.gauge_id, gauge_type: req.body.gauge_type, location: req.body.location || '',
    last_calibration_date: f.lastCalStr, calibration_frequency: f.calibFreq, next_calibration_date: f.nextCalDate,
    produced_quantity: f.producedQty, max_capacity: f.maxCapacity, remaining_capacity: f.remaining,
    capacity_percentage: f.capacityPct, status: f.status, notes: req.body.notes || '',
    last_modified_by: req.body.last_modified_by || 'Web Interface', created_at: now, updated_at: now
  };
  try {
    db.prepare(`INSERT INTO gauge_profiles (gauge_id,gauge_type,location,last_calibration_date,calibration_frequency,next_calibration_date,produced_quantity,max_capacity,remaining_capacity,capacity_percentage,status,notes,last_modified_by,created_at,updated_at)
      VALUES (@gauge_id,@gauge_type,@location,@last_calibration_date,@calibration_frequency,@next_calibration_date,@produced_quantity,@max_capacity,@remaining_capacity,@capacity_percentage,@status,@notes,@last_modified_by,@created_at,@updated_at)
      ON CONFLICT(gauge_id) DO UPDATE SET gauge_type=excluded.gauge_type,location=excluded.location,last_calibration_date=excluded.last_calibration_date,calibration_frequency=excluded.calibration_frequency,next_calibration_date=excluded.next_calibration_date,produced_quantity=excluded.produced_quantity,max_capacity=excluded.max_capacity,remaining_capacity=excluded.remaining_capacity,capacity_percentage=excluded.capacity_percentage,status=excluded.status,notes=excluded.notes,last_modified_by=excluded.last_modified_by,updated_at=excluded.updated_at`
    ).run(profile);
    writeAudit({ entity_id: profile.gauge_id, action: 'CREATE', changed_by: profile.last_modified_by, new_values: profile });
    res.json({ success: true, data: profile });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.put('/api/gauges/:id', (req, res) => {
  const now = new Date().toISOString();
  const f = calcGaugeFields(req.body);
  try {
    const old = db.prepare('SELECT * FROM gauge_profiles WHERE gauge_id=?').get(req.params.id);
    db.prepare(`UPDATE gauge_profiles SET gauge_type=?,location=?,last_calibration_date=?,calibration_frequency=?,next_calibration_date=?,produced_quantity=?,max_capacity=?,remaining_capacity=?,capacity_percentage=?,status=?,notes=?,last_modified_by=?,updated_at=? WHERE gauge_id=?`
    ).run(req.body.gauge_type,req.body.location||'',f.lastCalStr,f.calibFreq,f.nextCalDate,f.producedQty,f.maxCapacity,f.remaining,f.capacityPct,f.status,req.body.notes||'',req.body.last_modified_by||'Web Interface',now,req.params.id);
    writeAudit({ entity_id: req.params.id, action: 'UPDATE', changed_by: req.body.last_modified_by||'Web Interface', old_values: old, new_values: { ...req.body, status: f.status, capacity_percentage: f.capacityPct } });
    res.json({ success: true });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.delete('/api/gauges/:id', (req, res) => {
  try {
    const old = db.prepare('SELECT * FROM gauge_profiles WHERE gauge_id=?').get(req.params.id);
    db.prepare('DELETE FROM gauge_profiles WHERE gauge_id = ?').run(req.params.id);
    writeAudit({ entity_id: req.params.id, action: 'DELETE', changed_by: 'Web Interface', old_values: old });
    res.json({ success: true });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// Alerts
app.get('/api/alerts', (req, res) => {
  try {
    const rows = db.prepare('SELECT * FROM alerts ORDER BY created_at DESC').all();
    res.json({ success: true, data: rows.map(r => ({ ...r, acknowledged: r.acknowledged === 1 })) });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.put('/api/alerts/:id/acknowledge', (req, res) => {
  try {
    db.prepare('UPDATE alerts SET acknowledged = 1 WHERE alert_id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.delete('/api/alerts/:id', (req, res) => {
  try {
    db.prepare('DELETE FROM alerts WHERE alert_id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// ─── PIPELINES ────────────────────────────────────────────────────────────────
app.get('/api/pipelines', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM gauge_pipeline_allocation WHERE pipeline_id=p.pipeline_id AND is_active=1) as active_gauges
      FROM pipelines p ORDER BY pipeline_name ASC
    `).all();
    res.json({ success: true, data: rows });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.post('/api/pipelines', (req, res) => {
  try {
    const { pipeline_name, cell_name, description } = req.body;
    if (!pipeline_name) return res.status(400).json({ success: false, error: 'pipeline_name is required' });
    const result = db.prepare('INSERT INTO pipelines (pipeline_name, cell_name, description) VALUES (?,?,?)').run(pipeline_name, cell_name||'', description||'');
    const row = db.prepare('SELECT * FROM pipelines WHERE pipeline_id=?').get(result.lastInsertRowid);
    res.json({ success: true, data: row });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.put('/api/pipelines/:id', (req, res) => {
  try {
    const { pipeline_name, cell_name, description } = req.body;
    db.prepare('UPDATE pipelines SET pipeline_name=?, cell_name=?, description=? WHERE pipeline_id=?').run(pipeline_name, cell_name||'', description||'', req.params.id);
    const row = db.prepare('SELECT * FROM pipelines WHERE pipeline_id=?').get(req.params.id);
    res.json({ success: true, data: row });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.delete('/api/pipelines/:id', (req, res) => {
  try {
    db.prepare('DELETE FROM pipelines WHERE pipeline_id=?').run(req.params.id);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// ─── ALLOCATIONS ──────────────────────────────────────────────────────────────
// Get all allocations for a gauge
app.get('/api/gauges/:id/allocations', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT a.*, p.pipeline_name, p.cell_name
      FROM gauge_pipeline_allocation a
      JOIN pipelines p ON p.pipeline_id = a.pipeline_id
      WHERE a.gauge_id=? AND a.is_active=1
      ORDER BY p.pipeline_name
    `).all(req.params.id);
    res.json({ success: true, data: rows });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// Get all allocations for a pipeline
app.get('/api/pipelines/:id/allocations', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT a.*, 
             g.gauge_type, g.status, g.capacity_percentage,
             g.remaining_capacity, g.max_capacity, g.produced_quantity,
             g.next_calibration_date
      FROM gauge_pipeline_allocation a
      JOIN gauge_profiles g ON g.gauge_id = a.gauge_id
      WHERE a.pipeline_id=? AND a.is_active=1
      ORDER BY a.gauge_id
    `).all(req.params.id);
    res.json({ success: true, data: rows });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// Create allocation
app.post('/api/allocations', (req, res) => {
  try {
    const { gauge_id, pipeline_id, allocation_pct, effective_from } = req.body;
    if (!gauge_id || !pipeline_id) return res.status(400).json({ success: false, error: 'gauge_id and pipeline_id are required' });
    db.prepare('UPDATE gauge_pipeline_allocation SET is_active=0 WHERE gauge_id=? AND pipeline_id=?').run(gauge_id, pipeline_id);
    const result = db.prepare(`
      INSERT INTO gauge_pipeline_allocation (gauge_id, pipeline_id, allocation_pct, effective_from, is_active)
      VALUES (?,?,?,?,1)
    `).run(gauge_id, pipeline_id, allocation_pct||100, effective_from||new Date().toISOString().split('T')[0]);
    const row = db.prepare(`
      SELECT a.*, p.pipeline_name, p.cell_name
      FROM gauge_pipeline_allocation a
      JOIN pipelines p ON p.pipeline_id=a.pipeline_id
      WHERE a.allocation_id=?
    `).get(result.lastInsertRowid);
    writeAudit({ entity_type: 'allocation', entity_id: gauge_id, action: 'ALLOCATE', changed_by: 'Web Interface', new_values: { gauge_id, pipeline_id, pipeline_name: row.pipeline_name, allocation_pct: allocation_pct||100 } });
    res.json({ success: true, data: row });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// Update allocation
app.put('/api/allocations/:id', (req, res) => {
  try {
    const { allocation_pct, effective_from, effective_to } = req.body;
    db.prepare('UPDATE gauge_pipeline_allocation SET allocation_pct=?, effective_from=?, effective_to=? WHERE allocation_id=?')
      .run(allocation_pct, effective_from||null, effective_to||null, req.params.id);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// Delete allocation
app.delete('/api/allocations/:id', (req, res) => {
  try {
    const alloc = db.prepare('SELECT a.*, p.pipeline_name FROM gauge_pipeline_allocation a JOIN pipelines p ON p.pipeline_id=a.pipeline_id WHERE a.allocation_id=?').get(req.params.id);
    db.prepare('DELETE FROM gauge_pipeline_allocation WHERE allocation_id=?').run(req.params.id);
    if (alloc) writeAudit({ entity_type: 'allocation', entity_id: alloc.gauge_id, action: 'DEALLOCATE', changed_by: 'Web Interface', old_values: { gauge_id: alloc.gauge_id, pipeline_name: alloc.pipeline_name, allocation_pct: alloc.allocation_pct } });
    res.json({ success: true });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// ─── AUDIT ────────────────────────────────────────────────────────────────────
app.get('/api/audit', (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, parseInt(req.query.limit) || 20);
    const offset = (page - 1) * limit;
    const entity_id = req.query.gauge_id || req.query.entity_id || '';
    const action = req.query.action || '';
    const entity_type = req.query.entity_type || '';

    let where = 'WHERE 1=1';
    const params = [];
    if (entity_id) { where += ' AND entity_id LIKE ?'; params.push(`%${entity_id}%`); }
    if (action)    { where += ' AND action = ?'; params.push(action.toUpperCase()); }
    if (entity_type) { where += ' AND entity_type = ?'; params.push(entity_type); }

    const total = db.prepare(`SELECT COUNT(*) as cnt FROM audit_log ${where}`).get(...params).cnt;
    const rows  = db.prepare(`SELECT * FROM audit_log ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);

    const parsed = rows.map(r => ({
      ...r,
      old_values: r.old_values ? JSON.parse(r.old_values) : null,
      new_values: r.new_values ? JSON.parse(r.new_values) : null,
    }));

    res.json({ success: true, data: parsed, total, page, limit, total_pages: Math.ceil(total / limit) });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// Dashboard stats
app.get('/api/dashboard/stats', (req, res) => {
  try {
    const total = db.prepare('SELECT COUNT(*) as cnt FROM gauge_profiles').get().cnt;
    const overdue = db.prepare("SELECT COUNT(*) as cnt FROM gauge_profiles WHERE status='overdue'").get().cnt;
    const near = db.prepare("SELECT COUNT(*) as cnt FROM gauge_profiles WHERE status='near_limit' OR status='calibration_required'").get().cnt;
    const safe = db.prepare("SELECT COUNT(*) as cnt FROM gauge_profiles WHERE status='safe'").get().cnt;
    const unacknowledged = db.prepare('SELECT COUNT(*) as cnt FROM alerts WHERE acknowledged=0').get().cnt;
    const recentAlerts = db.prepare('SELECT * FROM alerts ORDER BY created_at DESC LIMIT 5').all();
    const criticalGauges = db.prepare("SELECT * FROM gauge_profiles WHERE status='overdue' OR status='calibration_required' ORDER BY updated_at DESC LIMIT 5").all();
    res.json({ success: true, data: { total_gauges: total, overdue_gauges: overdue, near_limit_gauges: near, safe_gauges: safe, unacknowledged_alerts: unacknowledged, recent_alerts: recentAlerts, critical_gauges: criticalGauges } });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// Upload / Import
app.post('/api/upload/validate', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'No file uploaded' });
    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const data = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
    if (!data.length) return res.status(400).json({ success: false, error: 'No data rows found' });
    const errors = [];
    const preview = data.slice(0, 5).map(r => normalizeHeaders(r));
    data.forEach((r, i) => { const n = normalizeHeaders(r); if (!n.gauge_id) errors.push(`Row ${i+2}: Missing Gauge ID`); if (!n.gauge_type) errors.push(`Row ${i+2}: Missing Gauge Type`); });
    res.json({ success: true, valid: errors.length === 0, total_rows: data.length, preview, errors });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.post('/api/upload/import', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'No file uploaded' });
    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const data = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
    if (!data.length) return res.status(400).json({ success: false, error: 'No data rows' });

    const replaceExisting = req.body.replace_existing === 'true';
    const skipDuplicates = req.body.skip_duplicates === 'true';
    const importUser = req.body.imported_by || 'Excel Import';
    const now = new Date().toISOString();
    const stats = { total_rows: data.length, inserted: 0, updated: 0, skipped: 0, errors: [], alerts_generated: 0 };

    const insertGauge = db.prepare(`INSERT INTO gauge_profiles (gauge_id,gauge_type,calibration_frequency,last_calibration_date,monthly_usage,produced_quantity,max_capacity,remaining_capacity,capacity_percentage,status,next_calibration_date,estimated_months_to_exhaustion,needs_immediate_attention,location,notes,last_modified_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const updateGauge = db.prepare(`UPDATE gauge_profiles SET gauge_type=?,calibration_frequency=?,last_calibration_date=?,monthly_usage=?,produced_quantity=?,max_capacity=?,remaining_capacity=?,capacity_percentage=?,status=?,next_calibration_date=?,estimated_months_to_exhaustion=?,needs_immediate_attention=?,last_modified_by=?,updated_at=? WHERE gauge_id=?`);
    const insertAlert = db.prepare(`INSERT OR IGNORE INTO alerts (alert_id,gauge_id,type,severity,message,created_at) VALUES (?,?,?,?,?,?)`);

    const doImport = db.transaction(() => {
      for (let i = 0; i < data.length; i++) {
        const norm = normalizeHeaders(data[i]);
        if (!norm.gauge_id) { stats.errors.push(`Row ${i+2}: Missing Gauge ID`); continue; }
        const gaugeId = String(norm.gauge_id).trim();
        const parsedDate = parseExcelDate(norm.last_calibration_date);
        if (!parsedDate) { stats.errors.push(`Row ${i+2}: Invalid date`); continue; }
        const f = calcGaugeFields({ calibration_frequency: norm.calibration_frequency||12, last_calibration_date: parsedDate, monthly_usage: norm.monthly_usage||0, produced_quantity: norm.produced_quantity||0, max_capacity: norm.max_capacity||1 });
        const existing = db.prepare('SELECT gauge_id FROM gauge_profiles WHERE gauge_id=?').get(gaugeId);
        if (existing) {
          if (replaceExisting) { updateGauge.run(norm.gauge_type||'',f.calibFreq,parsedDate,f.monthlyUsage,f.producedQty,f.maxCapacity,f.remaining,f.capacityPct,f.status,f.nextCalDate,f.estimatedMonthsToExhaustion,f.needsImmediateAttention?1:0,norm.last_modified_by||importUser,now,gaugeId); stats.updated++; }
          else if (skipDuplicates) { stats.skipped++; continue; }
          else { stats.errors.push(`Row ${i+2}: Gauge '${gaugeId}' already exists`); continue; }
        } else {
          insertGauge.run(gaugeId,norm.gauge_type||'',f.calibFreq,parsedDate,f.monthlyUsage,f.producedQty,f.maxCapacity,f.remaining,f.capacityPct,f.status,f.nextCalDate,f.estimatedMonthsToExhaustion,f.needsImmediateAttention?1:0,norm.location||'','',norm.last_modified_by||importUser,now,now);
          stats.inserted++;
        }
        const alerts = generateImportAlerts({ gauge_id: gaugeId }, f);
        for (const a of alerts) { insertAlert.run(a.alert_id,a.gauge_id,a.type,a.severity,a.message,a.created_at); stats.alerts_generated++; }
      }
    });
    doImport();
    writeAudit({ entity_type: 'import', entity_id: 'bulk', action: 'IMPORT', changed_by: importUser, new_values: { inserted: stats.inserted, updated: stats.updated, skipped: stats.skipped, file: req.file.originalname } });
    res.json({ success: true, message: `Import: ${stats.inserted} inserted, ${stats.updated} updated, ${stats.skipped} skipped`, data: stats });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/upload/template', (req, res) => {
  const templateData = [
    { 'Gauge ID':'EXAMPLE-001','Gauge Type':'Pressure Gauge','Calibration frequency (months)':12,'Last calibration date':'2024-01-15','Monthly usage':50,'Produced quantity':750,'Maximum capacity':1000,'Last modified by':'Admin' },
    { 'Gauge ID':'EXAMPLE-002','Gauge Type':'Temperature Gauge','Calibration frequency (months)':6,'Last calibration date':'2024-06-01','Monthly usage':25,'Produced quantity':400,'Maximum capacity':800,'Last modified by':'Technician' }
  ];
  const ws = XLSX.utils.json_to_sheet(templateData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Gauge Template');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="gauge-import-template.xlsx"');
  res.send(buf);
});

app.get('/api/export/excel', (req, res) => {
  const rows = db.prepare('SELECT * FROM gauge_profiles ORDER BY gauge_id').all();
  const exportData = rows.map(g => ({ 'Gauge ID':g.gauge_id,'Gauge Type':g.gauge_type,'Calibration frequency (months)':g.calibration_frequency,'Last calibration date':g.last_calibration_date,'Monthly usage':g.monthly_usage,'Produced quantity':g.produced_quantity,'Maximum capacity':g.max_capacity,'Remaining Capacity':g.remaining_capacity,'Status':g.status,'Next Calibration Date':g.next_calibration_date,'Last modified by':g.last_modified_by }));
  const ws = XLSX.utils.json_to_sheet(exportData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Gauge Profiles');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="gauge-profiles-export.xlsx"');
  res.send(buf);
});

// Admin
app.post('/api/admin/reset', (req, res) => {
  try {
    db.prepare('DELETE FROM alerts').run();
    db.prepare('DELETE FROM gauge_profiles').run();
    res.json({ success: true, message: 'All data cleared' });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// Catch-all: serve frontend
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ─── START ────────────────────────────────────────────────────────────────────
const server = app.listen(PORT, () => {
  console.log(`✅ Server running at http://localhost:${PORT}`);
  console.log(`📊 Dashboard: http://localhost:${PORT}`);
  console.log(`🔑 Login: admin / admin123`);
});

// WebSocket
const wss = new WebSocket.Server({ server });
wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'connected', message: 'WebSocket connected' }));
});

module.exports = { app, db };

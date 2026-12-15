'use client';

import React, { useState, useEffect, useRef } from 'react';

const STANDARD_5_VIEWS = ['PLAX', 'PSAX', 'A4C', 'A2C', 'A3C'];

const GRADE_OPTIONS = [
  { code: 'NDF', label: 'NORMAL DIASTOLIC FUNCTION (NDF)', short: 'NDF' },
  { code: 'G-1DD', label: 'GRADE-1 DIASTOLIC DYSFUNCTION (G-1DD)', short: 'G-1DD' },
  { code: 'G-2DD', label: 'GRADE-2 DIASTOLIC DYSFUNCTION (G-2DD)', short: 'G-2DD' },
  { code: 'G-3DD', label: 'GRADE-3 DIASTOLIC DYSFUNCTION (G-3DD)', short: 'G-3DD' },
];

const DOPPLER_MMODE_RE = /(doppler|\bcw\b|\bpw\b|\btdi\b|tissue|color|\bcfm\b|mmode|m-mode|m_mode|spectral|subcostal|suprasternal|\bivc\b)/i;

function detectStrict5View(filename) {
  const clean = filename.toLowerCase();
  if (DOPPLER_MMODE_RE.test(clean)) return null;
  const up = filename.toUpperCase();
  if (/(^|[^A-Z0-9])(PLAX|PARASTERNAL_LONG|LAX)([^A-Z0-9]|$)/.test(up)) return 'PLAX';
  if (/(^|[^A-Z0-9])(PSAX|PARASTERNAL_SHORT|SAX)([^A-Z0-9]|$)/.test(up)) return 'PSAX';
  if (/(^|[^A-Z0-9])(A4C|AP4|APICAL_4|4CH)([^A-Z0-9]|$)/.test(up)) return 'A4C';
  if (/(^|[^A-Z0-9])(A2C|AP2|APICAL_2|2CH)([^A-Z0-9]|$)/.test(up)) return 'A2C';
  if (/(^|[^A-Z0-9])(A3C|AP3|APICAL_3|3CH|APLAX)([^A-Z0-9]|$)/.test(up)) return 'A3C';
  return null;
}

export default function EchoTrainingWorkspace() {
  const backendBase = (process.env.NEXT_PUBLIC_ECHO_AI_URL || 'http://localhost:8000/analyze-study').replace(/\/analyze-study\/?$/, '');

  // Mode toggle: 'train' (N = 431) or 'validate' (N = 185)
  const [cohortMode, setCohortMode] = useState('train');

  // Selected Ground Truth from Dropdown
  const [selectedGroundTruth, setSelectedGroundTruth] = useState(GRADE_OPTIONS[0].label);

  // Staged / Uploaded Studies for Training (N=431) and Validation (N=185)
  const [trainingStudies, setTrainingStudies] = useState([]);
  const [validationStudies, setValidationStudies] = useState([]);

  // Left-side banner filter (clicking NDF, G-1DD, G-2DD, G-3DD opens patient list & missing-view audit)
  const [inspectedGrade, setInspectedGrade] = useState('G-1DD');

  // Live Floating Screen Modal State
  const [isLiveProcessing, setIsLiveProcessing] = useState(false);
  const [livePatientId, setLivePatientId] = useState('');
  const [liveBatchProgress, setLiveBatchProgress] = useState({ current: 0, total: 0 });
  const [liveViewStates, setLiveViewStates] = useState({
    PLAX: 'IDLE',
    PSAX: 'IDLE',
    A4C: 'IDLE',
    A2C: 'IDLE',
    A3C: 'IDLE',
  });

  // Validation Results Table (N=185)
  const [validationResults, setValidationResults] = useState([]);

  const trainFolderRef = useRef(null);
  const valFolderRef = useRef(null);

  useEffect(() => {
    fetch(`${backendBase}/training-status`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  }, [backendBase]);

  // Parse multiple patient folders and extract ONLY the 5 views (PLAX, PSAX, A4C, A2C, A3C)
  const parseMultiPatientFolders = (fileList, assignedGT) => {
    const grouped = {};
    for (const file of fileList) {
      const parts = (file.webkitRelativePath || file.name).split('/');
      const patientId = parts.length >= 2 ? parts[parts.length - 2] : 'Patient_01';
      if (!grouped[patientId]) grouped[patientId] = [];
      grouped[patientId].push(file);
    }

    return Object.entries(grouped).map(([patientId, pFiles]) => {
      const viewFiles = {};
      for (const f of pFiles) {
        const v = detectStrict5View(f.name);
        if (v && (!viewFiles[v] || f.size > viewFiles[v].size)) {
          viewFiles[v] = f;
        }
      }

      // Build exact view summary string: e.g. (PLAX, PSAX, A4C-MISSING, A2C, A3C-MISSING)
      const viewAuditString = STANDARD_5_VIEWS.map((v) => (viewFiles[v] ? v : `${v}-MISSING`)).join(', ');

      return {
        patientId,
        groundTruth: assignedGT,
        viewFiles,
        viewAuditString,
        viewStatuses: STANDARD_5_VIEWS.reduce((acc, v) => {
          acc[v] = viewFiles[v] ? 'READY' : 'MISSING';
          return acc;
        }, {}),
        trained: false,
      };
    });
  };

  // Multi-sample folder upload for Training (N = 431)
  const handleTrainingBatchUpload = (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const newEntries = parseMultiPatientFolders(files, selectedGroundTruth);

    setTrainingStudies((prev) => {
      const map = new Map(prev.map((item) => [item.patientId, item]));
      newEntries.forEach((entry) => map.set(entry.patientId, entry));
      return Array.from(map.values());
    });
    const shortCode = GRADE_OPTIONS.find((g) => g.label === selectedGroundTruth)?.short || 'NDF';
    setInspectedGrade(shortCode);
    e.target.value = '';
  };

  // Multi-sample folder upload for Validation (N = 185)
  const handleValidationBatchUpload = (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const newEntries = parseMultiPatientFolders(files, selectedGroundTruth);

    setValidationStudies((prev) => {
      const map = new Map(prev.map((item) => [item.patientId, item]));
      newEntries.forEach((entry) => map.set(entry.patientId, entry));
      return Array.from(map.values());
    });
    e.target.value = '';
  };

  // Train multiple samples at a time with LIVE floating screen updates (Blue -> Green / Red)
  const runBatchTraining = async () => {
    const queue = trainingStudies.filter((s) => !s.trained);
    const targets = queue.length > 0 ? queue : trainingStudies;
    if (!targets.length) return;

    setIsLiveProcessing(true);
    setLiveBatchProgress({ current: 0, total: targets.length });

    for (let i = 0; i < targets.length; i++) {
      const study = targets[i];
      setLivePatientId(study.patientId);
      setLiveBatchProgress({ current: i + 1, total: targets.length });

      // Mark available views as PROCESSING (Blue)
      const initialLive = {};
      STANDARD_5_VIEWS.forEach((v) => {
        initialLive[v] = study.viewFiles[v] ? 'PROCESSING' : 'MISSING';
      });
      setLiveViewStates({ ...initialLive });

      const formData = new FormData();
      formData.append('patient_id', study.patientId);
      formData.append('ground_truth', study.groundTruth);

      STANDARD_5_VIEWS.forEach((v) => {
        if (study.viewFiles[v]) {
          formData.append('files', study.viewFiles[v]);
          formData.append('views', v);
        }
      });

      try {
        const res = await fetch(`${backendBase}/train-single-study`, {
          method: 'POST',
          body: formData,
        });
        const data = await res.json();

        const updatedStatuses = {};
        STANDARD_5_VIEWS.forEach((v) => {
          const backendSt = data?.per_view_status?.[v];
          if (!study.viewFiles[v]) updatedStatuses[v] = 'MISSING';
          else if (backendSt === 'COMPLETED') updatedStatuses[v] = 'COMPLETED';
          else updatedStatuses[v] = 'ERROR';
        });

        setLiveViewStates(updatedStatuses);
        setTrainingStudies((prev) =>
          prev.map((item) =>
            item.patientId === study.patientId
              ? { ...item, viewStatuses: updatedStatuses, trained: data.status === 'completed' }
              : item
          )
        );
      } catch (err) {
        const errStatuses = {};
        STANDARD_5_VIEWS.forEach((v) => {
          errStatuses[v] = study.viewFiles[v] ? 'ERROR' : 'MISSING';
        });
        setLiveViewStates(errStatuses);
      }

      // Brief pause so user sees the green completed state per patient before advancing
      await new Promise((r) => setTimeout(r, 450));
    }

    setIsLiveProcessing(false);
  };

  // Run Validation Set (N = 185) based on trained cohort
  const runBatchValidation = async () => {
    if (!validationStudies.length) return;
    setIsLiveProcessing(true);
    setLiveBatchProgress({ current: 0, total: validationStudies.length });

    const outRows = [];
    for (let i = 0; i < validationStudies.length; i++) {
      const study = validationStudies[i];
      setLivePatientId(study.patientId);
      setLiveBatchProgress({ current: i + 1, total: validationStudies.length });

      const initialLive = {};
      STANDARD_5_VIEWS.forEach((v) => {
        initialLive[v] = study.viewFiles[v] ? 'PROCESSING' : 'MISSING';
      });
      setLiveViewStates({ ...initialLive });

      const formData = new FormData();
      formData.append('patient_id', study.patientId);
      formData.append('ground_truth', study.groundTruth);
      STANDARD_5_VIEWS.forEach((v) => {
        if (study.viewFiles[v]) {
          formData.append('files', study.viewFiles[v]);
          formData.append('views', v);
        }
      });

      try {
        const res = await fetch(`${backendBase}/validate-study`, {
          method: 'POST',
          body: formData,
        });
        const data = await res.json();

        const updatedStatuses = {};
        STANDARD_5_VIEWS.forEach((v) => {
          const st = data?.per_view_status?.[v];
          if (!study.viewFiles[v]) updatedStatuses[v] = 'MISSING';
          else if (st === 'COMPLETED') updatedStatuses[v] = 'COMPLETED';
          else updatedStatuses[v] = 'ERROR';
        });
        setLiveViewStates(updatedStatuses);

        outRows.push({
          patientId: study.patientId,
          groundTruth: data.ground_truth,
          aiPrediction: data.ai_prediction,
          confidenceScore: data.ai_confidence_out_of_5,
          isMatch: data.is_match,
          viewAudit: study.viewAuditString,
        });
        setValidationResults([...outRows]);
      } catch (err) {
        outRows.push({
          patientId: study.patientId,
          groundTruth: study.groundTruth,
          aiPrediction: 'ERROR',
          confidenceScore: '0 / 5 Views (0%)',
          isMatch: false,
          viewAudit: study.viewAuditString,
        });
        setValidationResults([...outRows]);
      }

      await new Promise((r) => setTimeout(r, 350));
    }

    setIsLiveProcessing(false);
  };

  // Helper: Status pill colors (Blue = Processing, Green = Completed, Red = Error)
  const getStatusBadgeStyle = (status) => {
    if (status === 'PROCESSING') {
      return { backgroundColor: '#dbeafe', color: '#1d4ed8', border: '1px solid #60a5fa', label: 'PROCESSING...' };
    }
    if (status === 'COMPLETED') {
      return { backgroundColor: '#dcfce7', color: '#15803d', border: '1px solid #4ade80', label: 'COMPLETED' };
    }
    if (status === 'ERROR') {
      return { backgroundColor: '#fee2e2', color: '#b91c1c', border: '1px solid #f87171', label: 'ERROR' };
    }
    if (status === 'READY') {
      return { backgroundColor: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', label: 'QUEUED (5-VIEW)' };
    }
    return { backgroundColor: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d', label: 'MISSING' };
  };

  // Counts per grade for Left-Side Banner
  const countsByGrade = GRADE_OPTIONS.reduce((acc, g) => {
    acc[g.short] = trainingStudies.filter((s) => s.groundTruth === g.label).length;
    return acc;
  }, {});

  const inspectedGradeObj = GRADE_OPTIONS.find((g) => g.short === inspectedGrade) || GRADE_OPTIONS[0];
  const inspectedStudies = trainingStudies.filter((s) => s.groundTruth === inspectedGradeObj.label);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '340px minmax(0, 1fr)', gap: 22, alignItems: 'start' }}>
      {/* ===================================================================== */}
      {/* LEFT-SIDE BANNER: Grade Counts (NDF, G-1DD, G-2DD, G-3DD) & View Audit */}
      {/* ===================================================================== */}
      <aside style={{ backgroundColor: '#ffffff', borderRadius: 14, border: '1px solid #cbd5e1', padding: 18, boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}>
        <div style={{ fontSize: 13, fontWeight: 800, color: '#0f172a', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
          Training Cohort Upload Tracker
        </div>
        <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
          Total Uploaded: <strong>{trainingStudies.length} / 431</strong> Studies • Click a grade to inspect files &amp; missing views:
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
          {GRADE_OPTIONS.map((g) => {
            const isSelected = inspectedGrade === g.short;
            return (
              <button
                key={g.short}
                onClick={() => setInspectedGrade(g.short)}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '11px 14px',
                  borderRadius: 10,
                  border: isSelected ? '2px solid #0284c7' : '1px solid #e2e8f0',
                  backgroundColor: isSelected ? '#f0f9ff' : '#f8fafc',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <div>
                  <div style={{ fontWeight: 800, fontSize: 13.5, color: '#0f172a' }}>{g.short}</div>
                  <div style={{ fontSize: 11, color: '#64748b' }}>{g.label}</div>
                </div>
                <span
                  style={{
                    padding: '4px 10px',
                    borderRadius: 999,
                    backgroundColor: isSelected ? '#0284c7' : '#e2e8f0',
                    color: isSelected ? '#ffffff' : '#0f172a',
                    fontWeight: 800,
                    fontSize: 13,
                  }}
                >
                  {countsByGrade[g.short] || 0}
                </span>
              </button>
            );
          })}
        </div>

        {/* Drilldown list showing patient filenames & missing views when a grade is clicked */}
        <div style={{ marginTop: 18, borderTop: '1px solid #e2e8f0', paddingTop: 14 }}>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: '#0369a1', marginBottom: 8 }}>
            {inspectedGradeObj.short} Uploaded Studies ({inspectedStudies.length})
          </div>

          {inspectedStudies.length === 0 ? (
            <div style={{ fontSize: 12, color: '#64748b', backgroundColor: '#f8fafc', padding: 12, borderRadius: 8 }}>
              No patient folders uploaded under <strong>{inspectedGradeObj.short}</strong> yet.
            </div>
          ) : (
            <div style={{ maxHeight: 420, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {inspectedStudies.map((st) => (
                <div
                  key={st.patientId}
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    border: '1px solid #e2e8f0',
                    backgroundColor: '#f8fafc',
                    fontSize: 12,
                  }}
                >
                  <div style={{ fontWeight: 700, color: '#0f172a', display: 'flex', justifyContent: 'space-between' }}>
                    <span>{st.patientId}</span>
                    <span style={{ fontSize: 11, color: st.trained ? '#15803d' : '#0284c7' }}>
                      {st.trained ? 'TRAINED' : 'STAGED'}
                    </span>
                  </div>
                  <div style={{ marginTop: 4, color: '#334155', fontFamily: 'monospace', fontSize: 11.5 }}>
                    ({st.viewAuditString})
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* ===================================================================== */}
      {/* MAIN WORKSPACE: Training Set (N = 431) & Validation Set (N = 185)     */}
      {/* ===================================================================== */}
      <section style={{ backgroundColor: '#ffffff', borderRadius: 14, border: '1px solid #cbd5e1', padding: 24, boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}>
        {/* Cohort Switcher Header */}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, borderBottom: '1px solid #e2e8f0', paddingBottom: 16 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 21, fontWeight: 800, color: '#0f172a' }}>
              {cohortMode === 'train'
                ? `Echo AI Training — Discovery Set (N = 431 | Uploaded: ${trainingStudies.length} / 431)`
                : `Echo AI Validation — Holdout Set (N = 185 | Uploaded: ${validationStudies.length} / 185)`}
            </h2>
            <p style={{ margin: '5px 0 0 0', fontSize: 13, color: '#475569' }}>
              Strictly analyzes 5 standard 2D views (PLAX, PSAX, A4C, A2C, A3C) across multi-patient batch uploads.
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8, backgroundColor: '#f1f5f9', padding: 4, borderRadius: 10 }}>
            <button
              onClick={() => setCohortMode('train')}
              style={{
                padding: '9px 16px',
                borderRadius: 8,
                border: 'none',
                backgroundColor: cohortMode === 'train' ? '#0284c7' : 'transparent',
                color: cohortMode === 'train' ? '#ffffff' : '#334155',
                fontWeight: 700,
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              1. Training Set (N = 431)
            </button>
            <button
              onClick={() => setCohortMode('validate')}
              style={{
                padding: '9px 16px',
                borderRadius: 8,
                border: 'none',
                backgroundColor: cohortMode === 'validate' ? '#0284c7' : 'transparent',
                color: cohortMode === 'validate' ? '#ffffff' : '#334155',
                fontWeight: 700,
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              2. Validation Set (N = 185)
            </button>
          </div>
        </div>

        {/* Ground Truth Dropdown Selector (Requirement #1) */}
        <div style={{ marginTop: 18, display: 'grid', gridTemplateColumns: 'minmax(280px, 1.2fr) minmax(240px, 1fr)', gap: 16, alignItems: 'end', backgroundColor: '#f8fafc', padding: 16, borderRadius: 12, border: '1px solid #e2e8f0' }}>
          <div>
            <label style={{ display: 'block', fontSize: 12.5, fontWeight: 800, color: '#0f172a', marginBottom: 6 }}>
              SELECT GROUND TRUTH DIASTOLIC FUNCTION GRADE
            </label>
            <select
              value={selectedGroundTruth}
              onChange={(e) => setSelectedGroundTruth(e.target.value)}
              style={{
                width: '100%',
                padding: '11px 12px',
                borderRadius: 8,
                border: '1px solid #94a3b8',
                backgroundColor: '#ffffff',
                fontSize: 13.5,
                fontWeight: 700,
                color: '#0f172a',
              }}
            >
              {GRADE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.label}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <input
              ref={cohortMode === 'train' ? trainFolderRef : valFolderRef}
              type="file"
              webkitdirectory="true"
              directory="true"
              multiple
              onChange={cohortMode === 'train' ? handleTrainingBatchUpload : handleValidationBatchUpload}
              style={{ display: 'none' }}
            />
            <button
              onClick={() => (cohortMode === 'train' ? trainFolderRef.current?.click() : valFolderRef.current?.click())}
              style={{
                width: '100%',
                padding: '12px 18px',
                borderRadius: 8,
                border: 'none',
                backgroundColor: '#0284c7',
                color: '#ffffff',
                fontWeight: 700,
                fontSize: 13.5,
                cursor: 'pointer',
              }}
            >
              + Upload Multiple Patient Folders ({cohortMode === 'train' ? 'Training' : 'Validation'})
            </button>
          </div>
        </div>

        {/* =================================================================== */}
        {/* TRAINING COHORT VIEW (N = 431)                                      */}
        {/* =================================================================== */}
        {cohortMode === 'train' && (
          <div style={{ marginTop: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a' }}>
                Staged Training Studies: {trainingStudies.length} / 431
              </div>
              <button
                onClick={runBatchTraining}
                disabled={isLiveProcessing || trainingStudies.length === 0}
                style={{
                  padding: '11px 22px',
                  borderRadius: 8,
                  border: 'none',
                  backgroundColor: isLiveProcessing || trainingStudies.length === 0 ? '#94a3b8' : '#15803d',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: 13.5,
                  cursor: isLiveProcessing || trainingStudies.length === 0 ? 'not-allowed' : 'pointer',
                }}
              >
                {isLiveProcessing ? 'Training in Progress...' : `Train AI on All Staged Samples (${trainingStudies.length})`}
              </button>
            </div>

            {trainingStudies.length > 0 && (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                  <thead>
                    <tr style={{ backgroundColor: '#f1f5f9', textAlign: 'left', color: '#334155' }}>
                      <th style={{ padding: '10px', borderBottom: '1px solid #cbd5e1' }}>Patient ID</th>
                      <th style={{ padding: '10px', borderBottom: '1px solid #cbd5e1' }}>Ground Truth</th>
                      <th style={{ padding: '10px', borderBottom: '1px solid #cbd5e1' }}>5-View Analysis Status (PLAX • PSAX • A4C • A2C • A3C)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trainingStudies.map((st) => (
                      <tr key={st.patientId} style={{ borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '10px', fontWeight: 700 }}>{st.patientId}</td>
                        <td style={{ padding: '10px', fontWeight: 600, color: '#0369a1' }}>{st.groundTruth}</td>
                        <td style={{ padding: '10px' }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            {STANDARD_5_VIEWS.map((v) => {
                              const badge = getStatusBadgeStyle(st.viewStatuses[v]);
                              return (
                                <span
                                  key={v}
                                  style={{
                                    padding: '3px 8px',
                                    borderRadius: 6,
                                    fontSize: 11,
                                    fontWeight: 700,
                                    backgroundColor: badge.backgroundColor,
                                    color: badge.color,
                                    border: badge.border,
                                  }}
                                >
                                  {v}: {badge.label}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* =================================================================== */}
        {/* VALIDATION COHORT VIEW (N = 185)                                    */}
        {/* =================================================================== */}
        {cohortMode === 'validate' && (
          <div style={{ marginTop: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a' }}>
                Validation Cohort Studies: {validationStudies.length} / 185
              </div>
              <button
                onClick={runBatchValidation}
                disabled={isLiveProcessing || validationStudies.length === 0}
                style={{
                  padding: '11px 22px',
                  borderRadius: 8,
                  border: 'none',
                  backgroundColor: isLiveProcessing || validationStudies.length === 0 ? '#94a3b8' : '#0284c7',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: 13.5,
                  cursor: isLiveProcessing || validationStudies.length === 0 ? 'not-allowed' : 'pointer',
                }}
              >
                {isLiveProcessing ? 'Validating Studies...' : `Evaluate Validation Samples (${validationStudies.length})`}
              </button>
            </div>

            {validationResults.length > 0 && (
              <div style={{ overflowX: 'auto', marginTop: 14 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ backgroundColor: '#0f172a', color: '#ffffff', textAlign: 'left' }}>
                      <th style={{ padding: '11px 12px' }}>Patient ID</th>
                      <th style={{ padding: '11px 12px' }}>GROUND TRUTH</th>
                      <th style={{ padding: '11px 12px' }}>AI PREDICTION</th>
                      <th style={{ padding: '11px 12px' }}>AI CONFIDENCE SCORE (OUT OF 5 VIEWS)</th>
                      <th style={{ padding: '11px 12px' }}>5-View Audit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {validationResults.map((row, idx) => (
                      <tr key={idx} style={{ borderBottom: '1px solid #cbd5e1', backgroundColor: row.isMatch ? '#f0fdf4' : '#ffffff' }}>
                        <td style={{ padding: '10px 12px', fontWeight: 700 }}>{row.patientId}</td>
                        <td style={{ padding: '10px 12px', fontWeight: 700, color: '#0f172a' }}>{row.groundTruth}</td>
                        <td style={{ padding: '10px 12px', fontWeight: 800, color: row.isMatch ? '#15803d' : '#b91c1c' }}>
                          {row.aiPrediction}
                        </td>
                        <td style={{ padding: '10px 12px', fontWeight: 800, color: '#0369a1' }}>{row.confidenceScore}</td>
                        <td style={{ padding: '10px 12px', fontSize: 11.5, fontFamily: 'monospace', color: '#475569' }}>
                          ({row.viewAudit})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* LIVE FLOATING PROCESSING OVERLAY ON SCREEN (Blue / Green / Red)       */}
      {/* ===================================================================== */}
      {isLiveProcessing && (
        <div
          style={{
            position: 'fixed',
            bottom: 24,
            right: 24,
            width: 440,
            backgroundColor: '#0f172a',
            color: '#ffffff',
            borderRadius: 14,
            padding: 20,
            boxShadow: '0 20px 35px rgba(0, 0, 0, 0.35)',
            border: '1px solid #38bdf8',
            zIndex: 9999,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: '#38bdf8', textTransform: 'uppercase' }}>
              LIVE 5-VIEW AI PROCESSING
            </span>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#cbd5e1' }}>
              Sample {liveBatchProgress.current} / {liveBatchProgress.total}
            </span>
          </div>

          <div style={{ fontSize: 16, fontWeight: 800, marginTop: 6 }}>
            Active Patient: {livePatientId}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
            {STANDARD_5_VIEWS.map((viewName) => {
              const st = liveViewStates[viewName] || 'IDLE';
              let bg = '#1e293b';
              let border = '#475569';
              let text = '#94a3b8';
              let statusLabel = 'WAITING';

              if (st === 'PROCESSING') {
                bg = '#1e3a8a';
                border = '#3b82f6';
                text = '#93c5fd';
                statusLabel = 'PROCESSING (LOADING)...';
              } else if (st === 'COMPLETED') {
                bg = '#14532d';
                border = '#22c55e';
                text = '#86efac';
                statusLabel = `${viewName} COMPLETED`;
              } else if (st === 'ERROR') {
                bg = '#7f1d1d';
                border = '#ef4444';
                text = '#fca5a5';
                statusLabel = `${viewName} ERROR`;
              } else if (st === 'MISSING') {
                bg = '#1e293b';
                border = '#64748b';
                text = '#cbd5e1';
                statusLabel = `${viewName}-MISSING`;
              }

              return (
                <div
                  key={viewName}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '8px 12px',
                    borderRadius: 8,
                    backgroundColor: bg,
                    border: `1px solid ${border}`,
                    fontSize: 12.5,
                    fontWeight: 700,
                  }}
                >
                  <span>{viewName}</span>
                  <span style={{ color: text }}>{statusLabel}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

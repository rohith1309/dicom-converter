'use client';

import React, { useState, useRef } from 'react';

const STANDARD_VIEWS = ['PLAX', 'PSAX', 'A4C', 'A2C', 'A3C'];

const DOPPLER_MMODE_RE = /(doppler|\bcw\b|\bpw\b|\btdi\b|tissue|color|\bcfm\b|mmode|m-mode|m_mode|spectral|subcostal|suprasternal|\bivc\b)/i;

function classifyClipFilename(filename) {
  const clean = filename.toLowerCase();
  if (!/\.(dcm|dic|dicom|mp4|avi|mov|mpeg)$/i.test(clean) && clean.includes('.')) {
    return { status: 'skip', view: null };
  }
  if (DOPPLER_MMODE_RE.test(clean)) {
    return { status: 'skip', view: null };
  }
  const up = filename.toUpperCase();
  if (/(^|[^A-Z0-9])(PLAX|PARASTERNAL_LONG|LAX)([^A-Z0-9]|$)/.test(up)) return { status: 'matched', view: 'PLAX' };
  if (/(^|[^A-Z0-9])(PSAX|PARASTERNAL_SHORT|SAX)([^A-Z0-9]|$)/.test(up)) return { status: 'matched', view: 'PSAX' };
  if (/(^|[^A-Z0-9])(A4C|AP4|APICAL_4|4CH)([^A-Z0-9]|$)/.test(up)) return { status: 'matched', view: 'A4C' };
  if (/(^|[^A-Z0-9])(A2C|AP2|APICAL_2|2CH)([^A-Z0-9]|$)/.test(up)) return { status: 'matched', view: 'A2C' };
  if (/(^|[^A-Z0-9])(A3C|AP3|APICAL_3|3CH|APLAX)([^A-Z0-9]|$)/.test(up)) return { status: 'matched', view: 'A3C' };
  return { status: 'candidate_2d', view: 'AUTO' };
}

const NON_DOPPLER_PARAMS = [
  { name: '1. Left Atrial Reservoir Strain (LARS)', normal: '> 23% (Mean ~39%)', g1: '20% – 23%', g2: '≤ 18%', g3: '< 15%', ref: 'JASE / ASE-EACVI 2025' },
  { name: '2. Left Atrial Conduit Strain (LAScd)', normal: '≥ 18% – 23%', g1: '14% – 17%', g2: '10% – 13%', g3: '< 10%', ref: 'EACVI Consensus' },
  { name: '3. Left Atrial Contractile Strain (LASct)', normal: '≥ 12% – 17%', g1: '≥ 14% (Augmented)', g2: '8% – 11%', g3: '< 8%', ref: 'EACVI Consensus' },
  { name: '4. Left Atrial Volume Index (LAVi)', normal: '16 – 34 mL/m²', g1: '≤ 34 mL/m²', g2: '> 34 mL/m²', g3: '> 48 mL/m²', ref: 'ASE / EACVI 2025' },
  { name: '5. LA Total Emptying Fraction (LAEF)', normal: '≥ 50% (45–68%)', g1: '45% – 49%', g2: '35% – 44%', g3: '< 35%', ref: 'JASE 2D LA Function' },
  { name: '6. LA Expansion Index (LAEI)', normal: '≥ 100% – 130%', g1: '80% – 99%', g2: '50% – 79%', g3: '< 50%', ref: '2D Volumetric Index' },
  { name: '7. LV Global Longitudinal Strain (LV GLS)', normal: '≤ -18%', g1: '-16% to -18%', g2: '-13% to -15.9%', g3: '> -13%', ref: 'ASE Strain Guidelines' },
  { name: '8. LV Early Diastolic Strain Rate (SR_E)', normal: '≥ 1.0 – 1.2 s⁻¹', g1: '0.8 – 0.99 s⁻¹', g2: '0.6 – 0.79 s⁻¹', g3: '< 0.6 s⁻¹', ref: '2D STE Diastolic Rate' },
  { name: '9. Mitral Annular Plane Systolic Excursion (MAPSE)', normal: '≥ 12 – 15 mm', g1: '10 – 11.9 mm', g2: '8 – 9.9 mm', g3: '< 8 mm', ref: '2D/M-Mode Annular Motion' },
  { name: '10. LV Diastolic Wall Strain (DWS)', normal: '≥ 0.33 – 0.40', g1: '0.28 – 0.32', g2: '0.22 – 0.27', g3: '< 0.22', ref: 'Takeda et al. / JACC' },
  { name: '11. LV Mass Index (LVMi) & RWT', normal: 'M ≤115 / F ≤95 g/m²; RWT ≤0.42', g1: 'Mild Concentric Remodeling', g2: 'LVH (RWT >0.42)', g3: 'Severe LVH', ref: 'ASE Chamber Quant.' },
  { name: '12. 2D LV Ejection Fraction (LVEF)', normal: 'M ≥52% / F ≥54% (HFpEF ≥50%)', g1: 'Preserved (≥50%)', g2: 'Preserved (≥50%)', g3: 'Preserved / Reduced', ref: 'ASE / EACVI 2025' },
];

const ASE_DOPPLER_PARAMS = [
  { name: "1. Mitral Annular e' Velocity", normal: "Septal ≥7, Lateral ≥10 cm/s", g1: "Septal ≤6 / Lat ≤7 cm/s", g2: "Reduced + ↑LAP", g3: "Markedly Reduced", ref: "ASE/EACVI July 2025" },
  { name: "2. Average E/e' Ratio", normal: "≤ 8 (Avg < 14)", g1: "< 14 (Normal LAP)", g2: "Avg ≥ 14 (Sept ≥15, Lat ≥13)", g3: "≥ 14 (Often > 20)", ref: "ASE/EACVI July 2025" },
  { name: "3. TR Vmax / PASP", normal: "< 2.8 m/s (< 35 mmHg)", g1: "< 2.8 m/s", g2: "≥ 2.8 m/s (PASP ≥35 mmHg)", g3: "≥ 2.8 m/s (Elevated)", ref: "ASE/EACVI July 2025" },
  { name: "4. Mitral Inflow E/A Ratio", normal: "0.8 – 2.0", g1: "≤ 0.8 (E ≤ 50 cm/s)", g2: "0.8 < E/A < 2.0", g3: "≥ 2.0", ref: "ASE/EACVI July 2025" },
  { name: "5. E-Wave Deceleration Time (DT)", normal: "160 – 220 ms", g1: "> 200 – 240 ms", g2: "160 – 200 ms", g3: "< 150 – 160 ms", ref: "ASE/EACVI 2025" },
  { name: "6. Pulmonary Vein S/D Ratio", normal: "S > D (S/D > 1.0)", g1: "S > D", g2: "S/D ≤ 0.67 (S < D)", g3: "Marked S Blunting", ref: "ASE/EACVI July 2025" },
  { name: "7. Pulmonary Vein Ar – A Duration", normal: "< 0 ms (Ar ≤ A)", g1: "< 30 ms", g2: "≥ 30 ms", g3: "≥ 30 ms", ref: "ASE/EACVI 2025" },
  { name: "8. Isovolumic Relaxation Time (IVRT)", normal: "70 – 90 ms", g1: "> 90 – 100 ms", g2: "≤ 70 ms", g3: "< 60 ms", ref: "ASE/EACVI July 2025" },
  { name: "9. Mid-Diastolic L-Wave", normal: "Absent", g1: "Absent", g2: "Present (> 20 cm/s)", g3: "Prominent (> 20 cm/s)", ref: "ASE/EACVI 2025" },
];

export default function EchoDiastolicFunctionApp() {
  // Active Top Navigation Tab: 'multi' | 'uni' | 'training'
  const [activeNav, setActiveNav] = useState('multi');
  // Right-Hand Reference Panel Tab: 'arch' | 'nondoppler' | 'doppler'
  const [sideTab, setSideTab] = useState('arch');
  const [openAccordion, setOpenAccordion] = useState(0);

  // Multi-Assess State
  const [batchStudies, setBatchStudies] = useState([]);
  const [batchResults, setBatchResults] = useState({});
  const [isBatchRunning, setIsBatchRunning] = useState(false);

  // Uni-Assess State
  const [singleStudy, setSingleStudy] = useState(null);
  const [singleResult, setSingleResult] = useState(null);
  const [isSingleRunning, setIsSingleRunning] = useState(false);

  // Training Manifest State
  const [trainingRows, setTrainingRows] = useState([]);

  const multiInputRef = useRef(null);
  const uniInputRef = useRef(null);

  const backendUrl = process.env.NEXT_PUBLIC_ECHO_AI_URL || 'http://localhost:8000/analyze-study';

  // Helper: Filter 40+ mixed echo study clips into the 5 target 2D B-mode views (PLAX, PSAX, A4C, A2C, A3C)
  const filterStudyFiles = (fileList) => {
    const matched = {};
    const candidates = [];
    let skippedDopplerCount = 0;

    for (const file of fileList) {
      const { status, view } = classifyClipFilename(file.name);
      if (status === 'skip') {
        skippedDopplerCount += 1;
        continue;
      }
      if (status === 'matched' && view) {
        if (!matched[view] || file.size > matched[view].size) {
          matched[view] = file;
        }
      } else if (status === 'candidate_2d') {
        candidates.push(file);
      }
    }

    // If filenames are generic (e.g., IM_0001.dcm..IM_0045.dcm in a raw machine export), pass up to 12 candidate 2D DICOMs so backend PanEcho view-classifier selects the 5 views
    const unmatchedViews = STANDARD_VIEWS.filter((v) => !matched[v]);
    const autoPool = unmatchedViews.length > 0 ? candidates.slice(0, 12) : [];

    return {
      matchedViews: matched,
      autoCandidates: autoPool,
      totalRawFiles: fileList.length,
      skippedDopplerCount,
    };
  };

  const handleMultiFolderUpload = (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;

    const groupedByPatient = {};
    for (const f of files) {
      const parts = (f.webkitRelativePath || f.name).split('/');
      const folderName = parts.length >= 2 ? parts[parts.length - 2] : 'Patient_Study_01';
      if (!groupedByPatient[folderName]) groupedByPatient[folderName] = [];
      groupedByPatient[folderName].push(f);
    }

    const parsed = Object.entries(groupedByPatient).map(([patientId, pFiles]) => ({
      patientId,
      ...filterStudyFiles(pFiles),
    }));

    setBatchStudies(parsed);
    setBatchResults({});
  };

  const handleSingleFolderUpload = (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const firstPath = files[0].webkitRelativePath || files[0].name;
    const parts = firstPath.split('/');
    const folderName = parts.length >= 2 ? parts[parts.length - 2] : 'Single_Patient_Study';

    setSingleStudy({
      patientId: folderName,
      ...filterStudyFiles(files),
    });
    setSingleResult(null);
  };

  const evaluateStudy = async (study) => {
    const formData = new FormData();
    Object.entries(study.matchedViews).forEach(([viewName, file]) => {
      formData.append('files', file);
      formData.append('views', viewName);
    });
    (study.autoCandidates || []).forEach((file) => {
      formData.append('files', file);
      formData.append('views', 'AUTO');
    });

    const res = await fetch(backendUrl, { method: 'POST', body: formData });
    if (!res.ok) throw new Error(`Inference server error (${res.status})`);
    return await res.json();
  };

  const runMultiAssess = async () => {
    if (!batchStudies.length) return;
    setIsBatchRunning(true);
    const out = {};
    for (const study of batchStudies) {
      try {
        out[study.patientId] = await evaluateStudy(study);
        setBatchResults({ ...out });
      } catch (err) {
        out[study.patientId] = { error: err.message };
        setBatchResults({ ...out });
      }
    }
    setIsBatchRunning(false);
  };

  const runUniAssess = async () => {
    if (!singleStudy) return;
    setIsSingleRunning(true);
    try {
      const data = await evaluateStudy(singleStudy);
      setSingleResult(data);
    } catch (err) {
      setSingleResult({ error: err.message });
    }
    setIsSingleRunning(false);
  };

  const renderDiagnosticReport = (report, titleLabel) => {
    if (!report) return null;
    if (report.error) {
      return (
        <div style={{ marginTop: 18, padding: 16, borderRadius: 10, backgroundColor: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' }}>
          <strong>Evaluation Error ({titleLabel}):</strong> {report.error}
        </div>
      );
    }

    const scores = report.ai_evaluation_scores || {};
    const evalCount = scores.evaluated_parameters_count ?? 0;
    const totalCount = scores.total_parameters_count ?? 12;
    const ingest = report.study_ingestion_summary;

    return (
      <div style={{ marginTop: 22, backgroundColor: '#ffffff', borderRadius: 12, border: '1px solid #e2e8f0', padding: 20, boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, borderBottom: '1px solid #e2e8f0', paddingBottom: 14 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#0284c7', textTransform: 'uppercase' }}>Diagnostic Output • {titleLabel}</div>
            <h3 style={{ margin: '4px 0 0 0', fontSize: 18, color: '#0f172a' }}>Doppler-Free 2D B-Mode Diastolic Evaluation Report</h3>
          </div>
          {ingest && (
            <div style={{ fontSize: 12, backgroundColor: '#f1f5f9', padding: '6px 12px', borderRadius: 8, color: '#334155' }}>
              Ingested <strong>{ingest.total_clips_uploaded}</strong> clips → Selected <strong>{ingest.standard_2d_views_selected}/5</strong> Standard 2D Views (Filtered out <strong>{ingest.filtered_out_clips_count}</strong> Doppler/M-Mode/extra clips)
            </div>
          )}
        </div>

        {/* Top Summary Cards (Item 9 Renames & Denominator-Based Confidence) */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 14, marginTop: 16 }}>
          <div style={{ padding: 14, borderRadius: 10, backgroundColor: '#f0f9ff', border: '1px solid #bae6fd' }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#0369a1' }}>AI LVDFA (LEFT VENTRICULAR DIASTOLIC FUNCTION ASSESMENT)</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: '#0f172a', marginTop: 6 }}>{report.lvdd_grade}</div>
            <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>DD Probability: {report.diastolic_dysfunction_score}</div>
          </div>

          <div style={{ padding: 14, borderRadius: 10, backgroundColor: '#f8fafc', border: '1px solid #cbd5e1' }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#334155' }}>AI LAP ASSESSMENT</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: '#0f172a', marginTop: 6 }}>{report.lap_status}</div>
            <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>LA Remodeling Score: {report.la_dilation_score}</div>
          </div>

          <div style={{ padding: 14, borderRadius: 10, backgroundColor: '#ecfdf5', border: '1px solid #a7f3d0' }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#047857' }}>ASSESSED PARAMETER CONFIDENCE (DENOMINATOR = {evalCount})</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: '#065f46', marginTop: 6 }}>
              {scores.patient_confidence_pct}% <span style={{ fontSize: 14, fontWeight: 600 }}>({evalCount}/{evalCount} assessed)</span>
            </div>
            <div style={{ fontSize: 12, color: '#047857', marginTop: 4 }}>
              Evaluated {evalCount} of {totalCount} non-Doppler parameters (denominator = {evalCount})
            </div>
          </div>
        </div>

        <div style={{ marginTop: 14, padding: 12, borderRadius: 8, backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 13, color: '#1e293b' }}>
          <strong>Clinical Justification:</strong> {report.justification}
        </div>

        {/* 12-Parameter Non-Doppler Evaluation Matrix */}
        <div style={{ marginTop: 18 }}>
          <h4 style={{ margin: '0 0 10px 0', fontSize: 15, color: '#0f172a' }}>
            Non-Doppler Parameter Quantification Matrix ({evalCount} Evaluated / {totalCount} Total — Denominator Used: {evalCount})
          </h4>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead>
                <tr style={{ backgroundColor: '#f1f5f9', textAlign: 'left', color: '#334155' }}>
                  <th style={{ padding: '9px 10px', borderBottom: '1px solid #cbd5e1' }}>Parameter</th>
                  <th style={{ padding: '9px 10px', borderBottom: '1px solid #cbd5e1' }}>Target View</th>
                  <th style={{ padding: '9px 10px', borderBottom: '1px solid #cbd5e1' }}>Status</th>
                  <th style={{ padding: '9px 10px', borderBottom: '1px solid #cbd5e1' }}>Derived Value</th>
                  <th style={{ padding: '9px 10px', borderBottom: '1px solid #cbd5e1' }}>Normal Cutoff</th>
                  <th style={{ padding: '9px 10px', borderBottom: '1px solid #cbd5e1' }}>Derivation / DICOM Audit</th>
                </tr>
              </thead>
              <tbody>
                {(report.non_doppler_report || []).map((row, idx) => (
                  <tr key={idx} style={{ borderBottom: '1px solid #e2e8f0' }}>
                    <td style={{ padding: '8px 10px', fontWeight: 600 }}>{row.parameter}</td>
                    <td style={{ padding: '8px 10px' }}>{row.view}</td>
                    <td style={{ padding: '8px 10px' }}>
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          backgroundColor: row.status === 'DERIVABLE' ? '#dcfce7' : '#f1f5f9',
                          color: row.status === 'DERIVABLE' ? '#166534' : '#64748b',
                        }}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td style={{ padding: '8px 10px', fontWeight: 600, color: '#0f172a' }}>{row.value}</td>
                    <td style={{ padding: '8px 10px', color: '#475569' }}>{row.normal_range}</td>
                    <td style={{ padding: '8px 10px', color: '#475569' }}>{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f1f5f9' }}>
      {/* Top Dark Navigation Header */}
      <header
        style={{
          backgroundColor: '#0b132b',
          color: '#ffffff',
          padding: '16px 28px',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 16,
        }}
      >
        <div>
          <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em' }}>
            Echo Diastolic Function - AI <span style={{ color: '#38bdf8' }}>(EDF-AI)</span>
          </div>
          <div style={{ fontSize: 12.5, color: '#cbd5e1', marginTop: 2 }}>
            Doppler-Free 2D B-Mode Diastolic Dysfunction Grading &amp; LAP Estimation (PLAX • PSAX • A4C • A2C • A3C)
          </div>
        </div>

        {/* Navigation Tabs (Items 3 & 4 Renamed) */}
        <nav style={{ display: 'flex', gap: 10 }}>
          <button
            onClick={() => setActiveNav('multi')}
            style={{
              padding: '9px 18px',
              borderRadius: 8,
              border: activeNav === 'multi' ? '1px solid #0284c7' : '1px solid #334155',
              backgroundColor: activeNav === 'multi' ? '#0284c7' : '#1e293b',
              color: '#ffffff',
              fontWeight: 700,
              fontSize: 13.5,
              cursor: 'pointer',
            }}
          >
            Multi-Assess
          </button>

          <button
            onClick={() => setActiveNav('uni')}
            style={{
              padding: '9px 18px',
              borderRadius: 8,
              border: activeNav === 'uni' ? '1px solid #0284c7' : '1px solid #334155',
              backgroundColor: activeNav === 'uni' ? '#0284c7' : '#1e293b',
              color: '#ffffff',
              fontWeight: 700,
              fontSize: 13.5,
              cursor: 'pointer',
            }}
          >
            Uni-Assess
          </button>

          <button
            onClick={() => setActiveNav('training')}
            style={{
              padding: '9px 18px',
              borderRadius: 8,
              border: activeNav === 'training' ? '1px solid #0284c7' : '1px solid #334155',
              backgroundColor: activeNav === 'training' ? '#0284c7' : '#1e293b',
              color: '#ffffff',
              fontWeight: 700,
              fontSize: 13.5,
              cursor: 'pointer',
            }}
          >
            Echo AI Training
          </button>
        </nav>
      </header>

      {/* Main Two-Column Content Grid */}
      <main style={{ maxWidth: 1480, margin: '24px auto', padding: '0 24px', display: 'grid', gridTemplateColumns: 'minmax(0, 1.85fr) minmax(360px, 1fr)', gap: 22, alignItems: 'start' }}>
        {/* Left Primary Workspace */}
        <div>
          {/* MULTI-ASSESS TAB (Items 5 & 7 Renamed + Kept Exact Subtext Line) */}
          {activeNav === 'multi' && (
            <section style={{ backgroundColor: '#ffffff', borderRadius: 14, border: '1px solid #e2e8f0', padding: 24, boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: '#0f172a' }}>
                Echo Diastolic Function - AI (EDF-AI) - Multi-Assess
              </h2>
              <p style={{ margin: '6px 0 18px 0', fontSize: 13.5, color: '#475569' }}>
                Select a parent directory containing patient subfolders (including full 40+ clip echo studies). Each subfolder automatically filters out Doppler/M-mode clips and maps only PLAX, PSAX, A4C, A2C, and A3C.
              </p>

              <input
                ref={multiInputRef}
                type="file"
                webkitdirectory="true"
                directory="true"
                multiple
                onChange={handleMultiFolderUpload}
                style={{ display: 'none' }}
              />

              <div
                onClick={() => multiInputRef.current?.click()}
                style={{
                  border: '2px dashed #38bdf8',
                  backgroundColor: '#f0f9ff',
                  borderRadius: 12,
                  padding: '38px 20px',
                  textAlign: 'center',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: 16.5, fontWeight: 700, color: '#0284c7' }}>
                  Tap to Upload Folder
                </div>
                <div style={{ fontSize: 12.5, color: '#475569', marginTop: 6 }}>
                  Supports uploading 50+ patient folders in one click • Auto-matches PLAX, PSAX, A4C, A2C, A3C files per folder
                </div>
              </div>

              {batchStudies.length > 0 && (
                <div style={{ marginTop: 20 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a' }}>
                      Detected Patient Study Folders: {batchStudies.length}
                    </div>
                    <button
                      onClick={runMultiAssess}
                      disabled={isBatchRunning}
                      style={{
                        padding: '10px 20px',
                        borderRadius: 8,
                        border: 'none',
                        backgroundColor: isBatchRunning ? '#94a3b8' : '#0284c7',
                        color: '#ffffff',
                        fontWeight: 700,
                        cursor: isBatchRunning ? 'not-allowed' : 'pointer',
                      }}
                    >
                      {isBatchRunning ? 'Evaluating Batch Studies...' : `Run Multi-Assess (${batchStudies.length} Studies)`}
                    </button>
                  </div>

                  {batchStudies.map((st) => (
                    <div key={st.patientId} style={{ padding: 14, borderRadius: 10, border: '1px solid #e2e8f0', marginBottom: 10, backgroundColor: '#f8fafc' }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
                        <strong>{st.patientId}</strong>
                        <span style={{ fontSize: 12.5, color: '#475569' }}>
                          Total Clips: <strong>{st.totalRawFiles}</strong> • Matched 2D Views: <strong>{Object.keys(st.matchedViews).join(', ') || 'Auto-Detecting 2D DICOMs'}</strong> • Doppler/M-Mode Filtered: <strong>{st.skippedDopplerCount}</strong>
                        </span>
                      </div>
                      {batchResults[st.patientId] && renderDiagnosticReport(batchResults[st.patientId], st.patientId)}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* UNI-ASSESS TAB (Items 6 & 7 Renamed + 40+ Clip Full Echo Filtering) */}
          {activeNav === 'uni' && (
            <section style={{ backgroundColor: '#ffffff', borderRadius: 14, border: '1px solid #e2e8f0', padding: 24, boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: '#0f172a' }}>
                Echo Diastolic Function - AI (EDF-AI) - Uni-Assess
              </h2>
              <p style={{ margin: '6px 0 18px 0', fontSize: 13.5, color: '#475569' }}>
                Upload a single patient folder (either 5 standard views or a complete 40+ clip echocardiography folder containing Doppler, M-mode, and 2D cine loops). Only the 5 standard 2D views (PLAX, PSAX, A4C, A2C, A3C) are extracted and evaluated.
              </p>

              <input
                ref={uniInputRef}
                type="file"
                webkitdirectory="true"
                directory="true"
                multiple
                onChange={handleSingleFolderUpload}
                style={{ display: 'none' }}
              />

              <div
                onClick={() => uniInputRef.current?.click()}
                style={{
                  border: '2px dashed #38bdf8',
                  backgroundColor: '#f0f9ff',
                  borderRadius: 12,
                  padding: '38px 20px',
                  textAlign: 'center',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: 16.5, fontWeight: 700, color: '#0284c7' }}>
                  Tap to Upload Folder
                </div>
                <div style={{ fontSize: 12.5, color: '#475569', marginTop: 6 }}>
                  Supports full 40+ clip echo folders or 5-view folders • Automatically filters out Doppler &amp; M-mode and evaluates PLAX, PSAX, A4C, A2C, A3C
                </div>
              </div>

              {singleStudy && (
                <div style={{ marginTop: 20, padding: 16, borderRadius: 10, border: '1px solid #cbd5e1', backgroundColor: '#f8fafc' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <div>
                      <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a' }}>Patient Folder: {singleStudy.patientId}</div>
                      <div style={{ fontSize: 12.5, color: '#475569', marginTop: 4 }}>
                        Total Files Scanned: <strong>{singleStudy.totalRawFiles}</strong> • Doppler/M-Mode Excluded: <strong>{singleStudy.skippedDopplerCount}</strong> • Direct 2D Views Matched: <strong>{Object.keys(singleStudy.matchedViews).join(', ') || 'Auto-View Routing Active'}</strong>
                      </div>
                    </div>

                    <button
                      onClick={runUniAssess}
                      disabled={isSingleRunning}
                      style={{
                        padding: '10px 20px',
                        borderRadius: 8,
                        border: 'none',
                        backgroundColor: isSingleRunning ? '#94a3b8' : '#0284c7',
                        color: '#ffffff',
                        fontWeight: 700,
                        cursor: isSingleRunning ? 'not-allowed' : 'pointer',
                      }}
                    >
                      {isSingleRunning ? 'Evaluating 5 Standard Views...' : 'Run Uni-Assess'}
                    </button>
                  </div>

                  {singleResult && renderDiagnosticReport(singleResult, singleStudy.patientId)}
                </div>
              )}
            </section>
          )}

          {/* ECHO AI TRAINING TAB */}
          {activeNav === 'training' && (
            <section style={{ backgroundColor: '#ffffff', borderRadius: 14, border: '1px solid #e2e8f0', padding: 24 }}>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: '#0f172a' }}>
                Echo AI Training — Discovery Cohort Manifest (N = 431)
              </h2>
              <p style={{ margin: '6px 0 16px 0', fontSize: 13.5, color: '#475569' }}>
                Assign ground-truth ASE/EACVI 2025 diastolic grades to 5-view 2D B-mode discovery studies for fine-tuning and CSV export.
              </p>
              <button
                onClick={() =>
                  setTrainingRows([
                    ...trainingRows,
                    { id: `SRIHER_TRAIN_${trainingRows.length + 1}`, grade: 'Normal', views: 'PLAX, PSAX, A4C, A2C, A3C' },
                  ])
                }
                style={{ padding: '9px 16px', borderRadius: 8, border: 'none', backgroundColor: '#0284c7', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
              >
                + Add Discovery Study Entry
              </button>
              {trainingRows.length > 0 && (
                <div style={{ marginTop: 14, fontSize: 13 }}>
                  {trainingRows.map((r, i) => (
                    <div key={i} style={{ padding: 10, borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between' }}>
                      <span><strong>{r.id}</strong> ({r.views})</span>
                      <span>Ground Truth: <strong>{r.grade}</strong></span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Right-Hand Interactive 3-Tab Reference & Methodology Sidebar (Items 1 & 2 Renamed) */}
        <aside style={{ backgroundColor: '#ffffff', borderRadius: 14, border: '1px solid #e2e8f0', padding: 18, boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
          <div style={{ display: 'flex', gap: 6, backgroundColor: '#f1f5f9', padding: 4, borderRadius: 10 }}>
            <button
              onClick={() => setSideTab('arch')}
              style={{
                flex: 1,
                padding: '8px 10px',
                borderRadius: 8,
                border: 'none',
                backgroundColor: sideTab === 'arch' ? '#0284c7' : 'transparent',
                color: sideTab === 'arch' ? '#ffffff' : '#334155',
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              Architecture and Methodology
            </button>

            <button
              onClick={() => setSideTab('nondoppler')}
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                border: 'none',
                backgroundColor: sideTab === 'nondoppler' ? '#0284c7' : 'transparent',
                color: sideTab === 'nondoppler' ? '#ffffff' : '#334155',
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              Non-Doppler (12)
            </button>

            <button
              onClick={() => setSideTab('doppler')}
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                border: 'none',
                backgroundColor: sideTab === 'doppler' ? '#0284c7' : 'transparent',
                color: sideTab === 'doppler' ? '#ffffff' : '#334155',
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              ASE Doppler (9)
            </button>
          </div>

          {sideTab === 'arch' && (
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 12.5, color: '#475569', marginBottom: 12 }}>
                Click each section to inspect the Doppler-free physiology steps, derivation pipeline, AI models, methods &amp; dependencies:
              </div>

              {[
                {
                  title: '1. Doppler Free Physiology Steps',
                  sub: 'How 2D B-mode myocardial motion replaces spectral Doppler',
                  body: 'Step 1: Acoustic window isolation (PLAX, PSAX, A4C, A2C, A3C) filtering out Doppler/M-mode.\nStep 2: Early diastolic untwisting & annular recoil kinematics captured across 16-frame cine loops.\nStep 3: Left atrial reservoir/conduit compliance & chamber emptying dynamics (LAEF, LAEI, SR_E).\nStep 4: Multi-view fusion mapping mechanical relaxation & LA remodeling into Normal, Grade I, Grade II, or Grade III LVDD and LAP status.',
                },
                {
                  title: '2. Output Derivation Technique (Technical Flowchart)',
                  sub: 'End-to-end tensor pipeline from raw DICOM to final JSON',
                  body: 'Raw Echo Folder (5 or 40+ clips) → DICOM/Filename Doppler & M-Mode Gate → 5-View Selection (PLAX, PSAX, A4C, A2C, A3C) → 9% Header Masking → 16-Frame 224×224 Tensor → PanEcho ConvNeXt + Temporal Transformer + Sector-Locked Cavity Tracker → AI LVDFA, AI LAP Assessment & Parameter-Denominator Confidence.',
                },
                {
                  title: '3. AI Models & Foundation Architecture Used',
                  sub: 'Spatiotemporal transformers & computer vision backbones',
                  body: 'CarDS-Yale PanEcho Foundation Model (ConvNeXt-Tiny 2D spatial encoder + Temporal Frame Transformer, JAMA June 2025) paired with OpenCV Connected-Component Sector Cavity Tracker and ConvNeXt final-stage Grad-CAM saliency overlays.',
                },
                {
                  title: '4. Clinical & Signal Processing Methods Used',
                  sub: 'Standardization, de-identification & biomarker formulas',
                  body: 'Top 9% ultrasound PHI banner masking, ImageNet normalization, connected-component acoustic fan isolation, post-systolic cavity recoil slope calibrated by DICOM FrameTime/fps, and ASE/EACVI 2025 staging thresholds.',
                },
                {
                  title: '5. Software Stack & Dependencies Used',
                  sub: 'Frontend, inference API & medical imaging libraries',
                  body: 'Next.js 14 (React 18), FastAPI + Uvicorn, PyTorch, timm, pydicom, pylibjpeg, OpenCV-Headless, NumPy, SciPy, and Docker Compose / Coolify deployment.',
                },
              ].map((item, idx) => (
                <div
                  key={idx}
                  onClick={() => setOpenAccordion(openAccordion === idx ? -1 : idx)}
                  style={{
                    border: '1px solid #cbd5e1',
                    borderRadius: 10,
                    padding: '12px 14px',
                    marginBottom: 10,
                    backgroundColor: '#f8fafc',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13.5, color: '#0f172a' }}>{item.title}</div>
                  <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>{item.sub}</div>
                  {openAccordion === idx && (
                    <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #e2e8f0', fontSize: 12.5, color: '#1e293b', whiteSpace: 'pre-line', lineHeight: 1.5 }}>
                      {item.body}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {sideTab === 'nondoppler' && (
            <div style={{ marginTop: 14, maxHeight: 620, overflowY: 'auto' }}>
              {NON_DOPPLER_PARAMS.map((p, i) => (
                <div key={i} style={{ padding: 10, border: '1px solid #e2e8f0', borderRadius: 8, marginBottom: 8, fontSize: 12 }}>
                  <div style={{ fontWeight: 700, color: '#0f172a' }}>{p.name}</div>
                  <div style={{ color: '#0369a1', marginTop: 3 }}>Normal: {p.normal}</div>
                  <div style={{ color: '#475569', marginTop: 2 }}>G1: {p.g1} | G2: {p.g2} | G3: {p.g3}</div>
                  <div style={{ color: '#94a3b8', fontSize: 11, marginTop: 2 }}>Ref: {p.ref}</div>
                </div>
              ))}
            </div>
          )}

          {sideTab === 'doppler' && (
            <div style={{ marginTop: 14, maxHeight: 620, overflowY: 'auto' }}>
              {ASE_DOPPLER_PARAMS.map((p, i) => (
                <div key={i} style={{ padding: 10, border: '1px solid #e2e8f0', borderRadius: 8, marginBottom: 8, fontSize: 12 }}>
                  <div style={{ fontWeight: 700, color: '#0f172a' }}>{p.name}</div>
                  <div style={{ color: '#0369a1', marginTop: 3 }}>Normal: {p.normal}</div>
                  <div style={{ color: '#475569', marginTop: 2 }}>G1: {p.g1} | G2: {p.g2} | G3: {p.g3}</div>
                  <div style={{ color: '#94a3b8', fontSize: 11, marginTop: 2 }}>Ref: {p.ref}</div>
                </div>
              ))}
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}

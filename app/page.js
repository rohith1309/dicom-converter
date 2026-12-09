'use client';

import { useState, useRef } from 'react';

const REQUIRED_VIEWS = ['PLAX', 'PSAX', 'A4C', 'A2C', 'A3C'];
const BACKEND_URL = process.env.NEXT_PUBLIC_ECHO_AI_URL || 'http://127.0.0.1:8000/analyze-study';

// 1. ALL NON-DOPPLER QUANTIFYING PARAMETERS (2D B-Mode, Speckle-Tracking & M-Mode)
const NON_DOPPLER_PARAMETERS = [
  {
    id: 'lars',
    name: 'Left Atrial Reservoir Strain (LARS)',
    view: 'A4C / A2C (2D STE)',
    normal: '> 23% (healthy mean ~39%)',
    grade1: '19% – 23% (mildly reduced)',
    grade2: '≤ 18% (elevated LAP threshold)',
    grade3: '< 12% – 14% (marked LA stiffness)',
    source: 'ASE/EACVI Diastolic Function Guidelines, JASE 2025; Nagueh & Khan, JACC Cardiovasc Imaging 2023',
  },
  {
    id: 'lascd',
    name: 'Left Atrial Conduit Strain (LAScd)',
    view: 'A4C / A2C (2D STE)',
    normal: '≥ 18% – 23% (absolute)',
    grade1: '12% – 17% (early relaxation impairment)',
    grade2: '8% – 12%',
    grade3: '< 8% (restrictive filling)',
    source: 'EACVI/ASE Consensus on LA Deformation, Eur Heart J Cardiovasc Imaging 2018 / JASE 2025',
  },
  {
    id: 'lasct',
    name: 'Left Atrial Contractile Strain (LASct)',
    view: 'A4C / A2C (2D STE)',
    normal: '≥ 12% – 17% (absolute)',
    grade1: '≥ 14% – 18% (compensatory booster pump)',
    grade2: '8% – 12% (declining booster)',
    grade3: '< 6% – 8% (LA mechanical failure)',
    source: 'EACVI/ASE LA Strain Standardization Task Force, Eur Heart J Cardiovasc Imaging 2018 / JASE 2025',
  },
  {
    id: 'lavi',
    name: 'Left Atrial Volume Index (LAVi)',
    view: 'A4C + A2C Biplane (2D)',
    normal: '16 – 34 mL/m²',
    grade1: '≤ 34 mL/m² (or borderline 34–38)',
    grade2: '> 34 mL/m² (35 – 48 mL/m²)',
    grade3: '> 48 mL/m² (severe chronic remodeling)',
    source: 'ASE/EACVI LV Diastolic Function Guidelines, JASE 2025',
  },
  {
    id: 'laef',
    name: 'LA Total Emptying Fraction (LAEF)',
    view: 'A4C / A2C (2D Cine)',
    normal: '≥ 50% (range 45% – 68%)',
    grade1: '45% – 52%',
    grade2: '35% – 44% (impaired reservoir emptying)',
    grade3: '< 35% (severe LA dysfunction)',
    source: 'ASE/EACVI Chamber Quantification & Diastolic Guidelines, JASE 2015 / 2025',
  },
  {
    id: 'laei',
    name: 'LA Expansion Index (LAEI)',
    view: 'A4C / A2C (2D Vol)',
    normal: '≥ 100% – 130%',
    grade1: '80% – 100%',
    grade2: '50% – 79%',
    grade3: '< 50% (markedly elevated LVEDP)',
    source: 'Hsiao et al. / ASE Diastolic Mechanics Compendium, JASE 2025',
  },
  {
    id: 'lv_gls',
    name: 'LV Global Longitudinal Strain (LV GLS)',
    view: 'A4C + A2C + A3C (2D STE)',
    normal: '≤ -18% (more negative, -18% to -24%)',
    grade1: '-16% to -18% (subclinical dysfunction)',
    grade2: '-14% to -16%',
    grade3: '> -14% (less negative)',
    source: 'ASE/EACVI Strain Standardization & HFpEF Guidelines, JASE 2025',
  },
  {
    id: 'sre',
    name: 'LV Early Diastolic Strain Rate (SR_E)',
    view: 'A4C / A2C / A3C (2D STE)',
    normal: '≥ 1.0 – 1.2 s⁻¹',
    grade1: '0.75 – 0.99 s⁻¹ (slowed recoil)',
    grade2: '0.55 – 0.74 s⁻¹',
    grade3: '< 0.55 s⁻¹',
    source: 'EACVI/ASE Speckle-Tracking Diastology Consensus, JASE 2025',
  },
  {
    id: 'mapse',
    name: 'Mitral Annular Plane Systolic Excursion (MAPSE)',
    view: 'A4C (2D / M-Mode)',
    normal: '≥ 12 – 15 mm',
    grade1: '10 – 12 mm (reduced long-axis recoil)',
    grade2: '8 – 10 mm',
    grade3: '< 8 mm',
    source: 'ASE/EACVI Longitudinal Function & Diastology Standards, JASE 2025',
  },
  {
    id: 'dws',
    name: 'LV Diastolic Wall Strain (DWS)',
    view: 'PLAX / PSAX (2D / M-Mode)',
    normal: '≥ 0.33 – 0.40',
    grade1: '0.28 – 0.33',
    grade2: '0.22 – 0.27 (increased myocardial stiffness)',
    grade3: '< 0.22 (high passive chamber stiffness)',
    source: 'Ohtani et al. / Takeda et al., JACC & JASE Diastolic Stiffness Reference 2024',
  },
  {
    id: 'lvmi',
    name: 'LV Mass Index (LVMi) & RWT',
    view: 'PLAX / PSAX (2D)',
    normal: '♂ ≤115 / ♀ ≤95 g/m² (RWT ≤0.42)',
    grade1: 'Mild concentric remodeling / LVH',
    grade2: 'Moderate LVH (♂ >131 / ♀ >108 g/m²)',
    grade3: 'Severe LVH (♂ ≥149 / ♀ ≥122 g/m²)',
    source: 'ASE/EACVI Cardiac Chamber Quantification Guidelines, JASE 2015 / 2025',
  },
  {
    id: 'lvef',
    name: '2D LV Ejection Fraction (LVEF)',
    view: 'A4C + A2C Biplane (2D)',
    normal: '≥ 52% (♂) / ≥ 54% (♀) [≥50% HFpEF]',
    grade1: '≥ 50% (preserved) or < 50% (HFrEF)',
    grade2: '≥ 50% (preserved) or < 50% (HFrEF)',
    grade3: '≥ 50% (preserved) or < 50% (HFrEF)',
    source: 'ASE/EACVI Diastolic Function Guidelines (Algorithm A vs B), JASE 2025',
  },
];

// 2. ALL ASE 2025 DOPPLER PARAMETERS (From ASE 2025 Flowchart & Guidelines)
const ASE_2025_DOPPLER_PARAMETERS = [
  {
    id: 'e_prime',
    name: 'Mitral Annular e′ Velocity (TDI)',
    view: 'A4C (Septal & Lateral TDI)',
    normal: 'Septal > 7, Lateral > 10, Avg > 6.5 cm/s',
    grade1: 'Septal ≤ 6, Lateral ≤ 7, or Avg ≤ 6.5 cm/s',
    grade2: 'Septal ≤ 6, Lateral ≤ 7, or Avg ≤ 6.5 cm/s',
    grade3: 'Septal ≤ 6, Lateral ≤ 7, or Avg ≤ 6.5 cm/s',
    source: 'ASE/EACVI Recommendations for LV Diastolic Function, JASE July 2025',
  },
  {
    id: 'e_e_prime',
    name: 'Average E/e′ Ratio',
    view: 'A4C (PW Mitral + TDI)',
    normal: 'Avg < 8 (Septal < 15, Lateral < 13)',
    grade1: 'Avg < 8 – 13 (Normal LAP)',
    grade2: 'Avg ≥ 14 (Septal ≥ 15 or Lateral ≥ 13)',
    grade3: 'Avg ≥ 14 (often > 18 – 20)',
    source: 'ASE/EACVI Recommendations for LV Diastolic Function, JASE July 2025',
  },
  {
    id: 'tr_vmax',
    name: 'Peak TR Velocity (TR Vmax) / PASP',
    view: 'A4C / PSAX / Subcostal (CW)',
    normal: 'TR Vmax < 2.8 m/s (PASP < 35 mmHg)',
    grade1: 'TR Vmax < 2.8 m/s (Normal LAP)',
    grade2: 'TR Vmax ≥ 2.8 m/s (PASP ≥ 35 mmHg)',
    grade3: 'TR Vmax ≥ 2.8 m/s (markedly elevated)',
    source: 'ASE/EACVI Recommendations for LV Diastolic Function, JASE July 2025',
  },
  {
    id: 'ea_ratio',
    name: 'Mitral Inflow E/A Ratio',
    view: 'A4C Mitral Leaflet Tips (PW)',
    normal: '0.8 – 2.0 (with normal e′ & Normal LAP)',
    grade1: 'E/A ≤ 0.8 (with Normal LAP)',
    grade2: '0.8 < E/A < 2.0 (with Increased LAP)',
    grade3: 'E/A ≥ 2.0 (Restrictive + Increased LAP)',
    source: 'ASE/EACVI LV Diastolic Function & LAP Flowchart, JASE July 2025',
  },
  {
    id: 'dt',
    name: 'Mitral E-Wave Deceleration Time (DT)',
    view: 'A4C Mitral Tips (PW)',
    normal: '160 – 220 ms',
    grade1: '> 200 – 240 ms (prolonged relaxation)',
    grade2: '160 – 200 ms (pseudonormalized)',
    grade3: '< 150 – 160 ms (rapid early deceleration)',
    source: 'ASE/EACVI Recommendations for LV Diastolic Function, JASE July 2025',
  },
  {
    id: 'pv_sd',
    name: 'Pulmonary Vein S/D Velocity Ratio',
    view: 'A4C Right Upper PV (PW)',
    normal: 'S/D > 0.67 (S ≥ D in adults)',
    grade1: 'S/D > 0.67 (Normal LAP)',
    grade2: 'S/D ≤ 0.67 (blunted systolic forward flow)',
    grade3: 'S/D ≤ 0.67 (marked diastolic predominance)',
    source: 'ASE/EACVI Supplemental LAP Criteria, JASE July 2025',
  },
  {
    id: 'pv_ar_a',
    name: 'Pulmonary Vein Ar – Mitral A Duration',
    view: 'A4C PV + Mitral Inflow (PW)',
    normal: 'Ar – A < 0 ms (or < 30 ms)',
    grade1: 'Ar – A < 30 ms (Normal LVEDP)',
    grade2: 'Ar – A ≥ 30 ms (elevated LVEDP)',
    grade3: 'Ar – A ≥ 30 ms (markedly prolonged Ar)',
    source: 'ASE/EACVI Diastolic Function Guidelines, JASE July 2025',
  },
  {
    id: 'ivrt',
    name: 'Isovolumic Relaxation Time (IVRT)',
    view: 'A5C / A3C LVOT-Mitral (CW)',
    normal: '70 – 90 ms',
    grade1: '> 90 – 100 ms (delayed MV opening)',
    grade2: '≤ 70 ms (if supplemental criteria needed)',
    grade3: '< 60 – 70 ms (early MV opening from high LAP)',
    source: 'ASE/EACVI Supplemental LAP Criteria, JASE July 2025',
  },
  {
    id: 'l_wave',
    name: 'Mid-Diastolic Mitral L-Wave Velocity',
    view: 'A4C Mitral Inflow (PW)',
    normal: 'Absent (or < 20 cm/s)',
    grade1: 'Absent',
    grade2: 'Present (≥ 20 – 40 cm/s)',
    grade3: 'Prominent (≥ 40 cm/s)',
    source: 'ASE/EACVI Diastolic Function Guidelines, JASE July 2025',
  },
];

function detectViewFromFilename(filename) {
  const upper = filename.toUpperCase();
  for (const v of REQUIRED_VIEWS) {
    if (upper.includes(v)) return v;
  }
  if (upper.includes('4CH') || upper.includes('AP4')) return 'A4C';
  if (upper.includes('2CH') || upper.includes('AP2')) return 'A2C';
  if (upper.includes('3CH') || upper.includes('AP3') || upper.includes('APLAX')) return 'A3C';
  if (upper.includes('LONG')) return 'PLAX';
  if (upper.includes('SHORT') || upper.includes('SAX')) return 'PSAX';
  return null;
}

function inferGroundTruthFromPath(pathStr) {
  const upper = pathStr.toUpperCase();
  if (upper.includes('GRADE_3') || upper.includes('GRADE-3') || upper.includes('GRADE3') || upper.includes('G3')) return 'Grade III';
  if (upper.includes('GRADE_2') || upper.includes('GRADE-2') || upper.includes('GRADE2') || upper.includes('G2')) return 'Grade II';
  if (upper.includes('GRADE_1') || upper.includes('GRADE-1') || upper.includes('GRADE1') || upper.includes('G1')) return 'Grade I';
  if (upper.includes('NORMAL') || upper.includes('CONTROL')) return 'Normal';
  return 'Unlabeled';
}

export default function EdfAiPlatform() {
  const [activeTab, setActiveTab] = useState('batch'); // 'batch' | 'single' | 'training'
  const [sideBannerTab, setSideBannerTab] = useState('non-doppler'); // 'non-doppler' | 'doppler'
  const [openParamIds, setOpenParamIds] = useState({ lars: true, e_prime: true });

  // Single-study state
  const [singleStudyId, setSingleStudyId] = useState('PATIENT-001');
  const [singleFiles, setSingleFiles] = useState({ PLAX: null, PSAX: null, A4C: null, A2C: null, A3C: null });

  // Multi-folder evaluation queue
  const [batchQueue, setBatchQueue] = useState([]);
  const [isRunning, setIsRunning] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [selectedStudyResult, setSelectedStudyResult] = useState(null);

  // Echo AI Training Cohort Builder state
  const [trainingCohort, setTrainingCohort] = useState([]);
  const [trainingCohortLabel, setTrainingCohortLabel] = useState('Auto-Detect from Folder Name');

  const singleFolderInputRef = useRef(null);
  const multiFolderInputRef = useRef(null);
  const trainingFolderInputRef = useRef(null);

  const toggleParamAccordion = (id) => {
    setOpenParamIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Single patient 5-view folder handler
  const handleSingleFolderSelect = (e) => {
    const files = Array.from(e.target.files || []).filter((f) => !f.name.startsWith('.'));
    if (!files.length) return;

    const relPath = files[0].webkitRelativePath || '';
    const folderName = relPath.split('/')[0] || 'PATIENT-001';
    setSingleStudyId(folderName);
    setErrorMsg('');

    const mapped = { PLAX: null, PSAX: null, A4C: null, A2C: null, A3C: null };
    const unassigned = [];

    for (const file of files) {
      const detected = detectViewFromFilename(file.name);
      if (detected && !mapped[detected]) {
        mapped[detected] = file;
      } else {
        unassigned.push(file);
      }
    }

    for (const v of REQUIRED_VIEWS) {
      if (!mapped[v] && unassigned.length > 0) {
        mapped[v] = unassigned.shift();
      }
    }

    setSingleFiles(mapped);
    e.target.value = '';
  };

  // Multi-folder batch evaluation handler
  const handleMultiFolderSelect = (e) => {
    const files = Array.from(e.target.files || []).filter((f) => !f.name.startsWith('.'));
    if (!files.length) return;
    setErrorMsg('');

    const grouped = new Map();

    for (const file of files) {
      const parts = (file.webkitRelativePath || file.name).split('/');
      const folderName = parts.length >= 2 ? parts[parts.length - 2] : 'ROOT_STUDY';

      if (!grouped.has(folderName)) {
        grouped.set(folderName, {
          studyId: folderName,
          views: { PLAX: null, PSAX: null, A4C: null, A2C: null, A3C: null },
          unassigned: [],
          status: 'queued',
          result: null,
          error: '',
        });
      }

      const entry = grouped.get(folderName);
      const detected = detectViewFromFilename(file.name);
      if (detected && !entry.views[detected]) {
        entry.views[detected] = file;
      } else {
        entry.unassigned.push(file);
      }
    }

    const parsedStudies = Array.from(grouped.values()).map((study) => {
      for (const v of REQUIRED_VIEWS) {
        if (!study.views[v] && study.unassigned.length > 0) {
          study.views[v] = study.unassigned.shift();
        }
      }
      const viewCount = REQUIRED_VIEWS.filter((v) => study.views[v] !== null).length;
      return { ...study, viewCount };
    });

    setBatchQueue((prev) => [...prev, ...parsedStudies]);
    e.target.value = '';
  };

  // Echo AI Training folder ingestion handler
  const handleTrainingFolderSelect = (e) => {
    const files = Array.from(e.target.files || []).filter((f) => !f.name.startsWith('.'));
    if (!files.length) return;

    const grouped = new Map();
    for (const file of files) {
      const parts = (file.webkitRelativePath || file.name).split('/');
      const folderName = parts.length >= 2 ? parts[parts.length - 2] : 'TRAIN_STUDY';
      const fullPath = parts.slice(0, -1).join('/');

      if (!grouped.has(folderName)) {
        const autoLabel = inferGroundTruthFromPath(fullPath);
        const finalLabel =
          trainingCohortLabel === 'Auto-Detect from Folder Name'
            ? autoLabel
            : trainingCohortLabel;
        grouped.set(folderName, {
          studyId: folderName,
          label: finalLabel,
          views: { PLAX: null, PSAX: null, A4C: null, A2C: null, A3C: null },
          unassigned: [],
        });
      }

      const entry = grouped.get(folderName);
      const detected = detectViewFromFilename(file.name);
      if (detected && !entry.views[detected]) {
        entry.views[detected] = file;
      } else {
        entry.unassigned.push(file);
      }
    }

    const parsed = Array.from(grouped.values()).map((s) => {
      for (const v of REQUIRED_VIEWS) {
        if (!s.views[v] && s.unassigned.length > 0) s.views[v] = s.unassigned.shift();
      }
      return {
        ...s,
        viewCount: REQUIRED_VIEWS.filter((v) => s.views[v] !== null).length,
      };
    });

    setTrainingCohort((prev) => [...prev, ...parsed]);
    e.target.value = '';
  };

  const analyzeOneStudy = async (studyIdLabel, viewMap) => {
    const entries = REQUIRED_VIEWS.map((v) => [v, viewMap[v]]).filter(([, f]) => f !== null);
    if (entries.length === 0) {
      throw new Error(`Please attach at least 1 view cine loop for ${studyIdLabel} before running evaluation.`);
    }

    const formData = new FormData();
    for (const [viewKey, file] of entries) {
      formData.append('files', file);
      formData.append('views', viewKey);
    }

    const res = await fetch(BACKEND_URL, { method: 'POST', body: formData });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`AI Backend Error (${res.status}): ${txt}`);
    }
    return await res.json();
  };

  const handleRunSingleStudy = async () => {
    setIsRunning(true);
    setErrorMsg('');
    setProgressText(`Evaluating ${singleStudyId}...`);
    try {
      const result = await analyzeOneStudy(singleStudyId, singleFiles);
      const record = {
        studyId: singleStudyId,
        views: singleFiles,
        viewCount: REQUIRED_VIEWS.filter((v) => singleFiles[v] !== null).length,
        status: 'done',
        result,
        error: '',
      };
      setSelectedStudyResult(record);
      setBatchQueue((prev) => [record, ...prev.filter((p) => p.studyId !== singleStudyId)]);
      setProgressText(`Completed ${singleStudyId}.`);
    } catch (err) {
      setErrorMsg(err.message);
      setProgressText('');
    } finally {
      setIsRunning(false);
    }
  };

  const handleRunBatchQueue = async () => {
    const pending = batchQueue.filter((item) => item.status !== 'done');
    if (!pending.length) return;

    setIsRunning(true);
    setErrorMsg('');

    for (let i = 0; i < pending.length; i++) {
      const item = pending[i];
      setProgressText(`Evaluating folder ${i + 1} of ${pending.length}: ${item.studyId}...`);
      setBatchQueue((prev) =>
        prev.map((q) => (q.studyId === item.studyId ? { ...q, status: 'processing', error: '' } : q))
      );

      try {
        const result = await analyzeOneStudy(item.studyId, item.views);
        const updatedItem = { ...item, status: 'done', result, error: '' };
        setBatchQueue((prev) => prev.map((q) => (q.studyId === item.studyId ? updatedItem : q)));
        if (i === 0) setSelectedStudyResult(updatedItem);
      } catch (err) {
        setBatchQueue((prev) =>
          prev.map((q) => (q.studyId === item.studyId ? { ...q, status: 'error', error: err.message } : q))
        );
      }
    }

    setProgressText(`Evaluation complete (${pending.length} patient folders processed).`);
    setIsRunning(false);
  };

  const handleExportResultsCSV = () => {
    const completed = batchQueue.filter((q) => q.status === 'done' && q.result);
    if (!completed.length) return;

    const headers = [
      'study_id',
      'predicted_lvdd_grade',
      'predicted_lap_status',
      'dd_probability',
      'la_dilation_probability',
      'estimated_2d_lvef_pct',
      'views_evaluated',
      'a4c_recoil_slope',
      'a4c_emptying_fraction_pct',
      'clinical_justification',
    ];

    const rows = completed.map((item) => {
      const r = item.result;
      const a4c = r.views?.A4C?.biomarkers || {};
      const values = [
        item.studyId,
        r.lvdd_grade,
        r.lap_status,
        r.diastolic_dysfunction_score,
        r.la_dilation_score,
        r.estimated_lvef ?? '',
        Object.keys(r.views || {}).join('+'),
        a4c.recoil_slope ?? '',
        a4c.emptying_fraction ?? '',
        r.justification,
      ];
      return values.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',');
    });

    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `EDF_AI_Evaluation_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportTrainingManifestCSV = () => {
    if (!trainingCohort.length) return;
    const headers = ['study_id', 'ground_truth_label', 'plax_file', 'psax_file', 'a4c_file', 'a2c_file', 'a3c_file', 'view_count'];
    const rows = trainingCohort.map((s) =>
      [
        s.studyId,
        s.label,
        s.views.PLAX?.name || '',
        s.views.PSAX?.name || '',
        s.views.A4C?.name || '',
        s.views.A2C?.name || '',
        s.views.A3C?.name || '',
        s.viewCount,
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(',')
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `EDF_AI_Training_Manifest_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f8fafc' }}>
      {/* Top Navigation Bar */}
      <header style={{ backgroundColor: '#0f172a', color: '#ffffff', padding: '14px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <div style={{ fontSize: '20px', fontWeight: '800', letterSpacing: '-0.02em' }}>
            Echo Diastolic Function - AI <span style={{ color: '#38bdf8' }}>(EDF-AI)</span>
          </div>
          <div style={{ fontSize: '12px', color: '#94a3b8' }}>
            Doppler-Free 2D B-Mode Diastolic Dysfunction Grading &amp; LAP Estimation (PLAX • PSAX • A4C • A2C • A3C)
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            onClick={() => { setActiveTab('batch'); setErrorMsg(''); }}
            style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', backgroundColor: activeTab === 'batch' ? '#0284c7' : '#1e293b', color: '#ffffff', fontWeight: '700', fontSize: '13px', cursor: 'pointer' }}
          >
            Multi-Folder Batch (50+ Studies)
          </button>
          <button
            onClick={() => { setActiveTab('single'); setErrorMsg(''); }}
            style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', backgroundColor: activeTab === 'single' ? '#0284c7' : '#1e293b', color: '#ffffff', fontWeight: '700', fontSize: '13px', cursor: 'pointer' }}
          >
            Single Patient Folder
          </button>
          <button
            onClick={() => { setActiveTab('training'); setErrorMsg(''); }}
            style={{ padding: '8px 14px', borderRadius: '8px', border: activeTab === 'training' ? 'none' : '1px solid #38bdf8', backgroundColor: activeTab === 'training' ? '#059669' : '#0f172a', color: '#ffffff', fontWeight: '700', fontSize: '13px', cursor: 'pointer' }}
          >
            Echo AI Training
          </button>
        </div>
      </header>

      {/* Main Two-Column Workspace: Left Evaluation/Training + Right Dual Reference Side Banner */}
      <div style={{ maxWidth: '1480px', margin: '0 auto', padding: '22px 20px 64px 20px', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 410px', gap: '20px', alignItems: 'start' }}>
        
        {/* LEFT COLUMN: Evaluation & Training Tabs */}
        <div>
          {/* TAB 1: MULTI-FOLDER BATCH EVALUATION */}
          {activeTab === 'batch' && (
            <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '22px', marginBottom: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
                <div>
                  <h1 style={{ fontSize: '18.5px', fontWeight: '800', margin: 0 }}>Batch Multi-Folder Evaluation (50+ Patient Folders)</h1>
                  <p style={{ fontSize: '12.5px', color: '#64748b', margin: '4px 0 0 0' }}>
                    Select a parent directory containing patient subfolders. Each subfolder is automatically grouped and mapped to PLAX, PSAX, A4C, A2C, and A3C.
                  </p>
                </div>

                {batchQueue.length > 0 && (
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {batchQueue.some((q) => q.status === 'done') && (
                      <button
                        onClick={handleExportResultsCSV}
                        style={{ padding: '7px 12px', borderRadius: '8px', border: 'none', backgroundColor: '#059669', color: '#ffffff', fontWeight: '700', fontSize: '12px', cursor: 'pointer' }}
                      >
                        Export Evaluation CSV
                      </button>
                    )}
                    <button
                      onClick={() => { setBatchQueue([]); setSelectedStudyResult(null); setErrorMsg(''); }}
                      style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', backgroundColor: '#ffffff', color: '#475569', fontWeight: '600', fontSize: '12px', cursor: 'pointer' }}
                    >
                      Clear Queue
                    </button>
                  </div>
                )}
              </div>

              <div
                onClick={() => multiFolderInputRef.current?.click()}
                style={{ border: '2px dashed #0284c7', backgroundColor: '#f0f9ff', borderRadius: '14px', padding: '26px', textAlign: 'center', cursor: 'pointer' }}
              >
                <div style={{ fontSize: '15.5px', fontWeight: '800', color: '#0369a1' }}>
                  + Select Parent Directory Containing Patient Subfolders
                </div>
                <div style={{ fontSize: '12px', color: '#475569', marginTop: '4px' }}>
                  Supports uploading 50+ patient folders in one click • Auto-matches PLAX, PSAX, A4C, A2C, A3C files per folder
                </div>
                <input
                  ref={multiFolderInputRef}
                  type="file"
                  webkitdirectory="true"
                  directory="true"
                  multiple
                  onChange={handleMultiFolderSelect}
                  style={{ display: 'none' }}
                />
              </div>

              {batchQueue.length > 0 && (
                <>
                  <div style={{ marginTop: '16px', maxHeight: '320px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '12px' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                      <thead style={{ backgroundColor: '#f8fafc', position: 'sticky', top: 0 }}>
                        <tr style={{ textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                          <th style={{ padding: '10px 12px' }}>Patient Folder</th>
                          <th style={{ padding: '10px 12px' }}>Detected Views</th>
                          <th style={{ padding: '10px 12px' }}>AI LVDD Grade</th>
                          <th style={{ padding: '10px 12px' }}>AI LAP Status</th>
                          <th style={{ padding: '10px 12px' }}>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {batchQueue.map((item) => (
                          <tr
                            key={item.studyId}
                            onClick={() => item.result && setSelectedStudyResult(item)}
                            style={{ borderBottom: '1px solid #f1f5f9', cursor: item.result ? 'pointer' : 'default', backgroundColor: selectedStudyResult?.studyId === item.studyId ? '#f0f9ff' : '#ffffff' }}
                          >
                            <td style={{ padding: '10px 12px', fontWeight: '700' }}>{item.studyId}</td>
                            <td style={{ padding: '10px 12px', color: '#475569' }}>
                              {REQUIRED_VIEWS.filter((v) => item.views[v]).join(', ') || 'None'} ({item.viewCount}/5)
                            </td>
                            <td style={{ padding: '10px 12px', fontWeight: '800', color: '#065f46' }}>
                              {item.result?.lvdd_grade || '—'}
                            </td>
                            <td style={{ padding: '10px 12px', fontWeight: '700', color: item.result?.lap_status?.includes('Increased') ? '#b91c1c' : '#0369a1' }}>
                              {item.result?.lap_status || '—'}
                            </td>
                            <td style={{ padding: '10px 12px', fontSize: '12px' }}>
                              {item.status === 'done' && <span style={{ color: '#059669', fontWeight: '700' }}>Done (Click to inspect)</span>}
                              {item.status === 'processing' && <span style={{ color: '#0284c7', fontWeight: '700' }}>Analyzing...</span>}
                              {item.status === 'queued' && <span style={{ color: '#64748b' }}>Queued</span>}
                              {item.status === 'error' && <span style={{ color: '#dc2626' }}>{item.error}</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <button
                    onClick={handleRunBatchQueue}
                    disabled={isRunning || !batchQueue.some((q) => q.status !== 'done')}
                    style={{ width: '100%', marginTop: '14px', padding: '14px', borderRadius: '10px', border: 'none', backgroundColor: isRunning ? '#94a3b8' : '#0284c7', color: '#ffffff', fontWeight: '800', fontSize: '14.5px', cursor: isRunning ? 'not-allowed' : 'pointer' }}
                  >
                    {isRunning ? progressText : `Run EDF-AI Grading + LAP Evaluation on All ${batchQueue.filter((q) => q.status !== 'done').length} Queued Folders`}
                  </button>
                </>
              )}
            </div>
          )}

          {/* TAB 2: SINGLE PATIENT FOLDER */}
          {activeTab === 'single' && (
            <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '22px', marginBottom: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '16px' }}>
                <div>
                  <h1 style={{ fontSize: '18.5px', fontWeight: '800', margin: 0 }}>Single Patient Folder Upload (5 Standard Views)</h1>
                  <p style={{ fontSize: '12.5px', color: '#64748b', margin: '3px 0 0 0' }}>
                    Upload a 5-view patient folder or assign PLAX, PSAX, A4C, A2C, and A3C clips individually
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => singleFolderInputRef.current?.click()}
                    style={{ padding: '8px 13px', borderRadius: '8px', border: '1px solid #0284c7', backgroundColor: '#f0f9ff', color: '#0369a1', fontWeight: '700', fontSize: '12.5px', cursor: 'pointer' }}
                  >
                    Upload 5-View Folder
                  </button>
                  <input
                    ref={singleFolderInputRef}
                    type="file"
                    webkitdirectory="true"
                    directory="true"
                    multiple
                    onChange={handleSingleFolderSelect}
                    style={{ display: 'none' }}
                  />
                  <input
                    type="text"
                    value={singleStudyId}
                    onChange={(e) => setSingleStudyId(e.target.value)}
                    style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontWeight: '700', width: '130px' }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: '10px' }}>
                {REQUIRED_VIEWS.map((viewKey) => {
                  const file = singleFiles[viewKey];
                  return (
                    <label
                      key={viewKey}
                      style={{ border: file ? '2px solid #0284c7' : '1.5px dashed #cbd5e1', backgroundColor: file ? '#f0f9ff' : '#f8fafc', borderRadius: '12px', padding: '12px', cursor: 'pointer' }}
                    >
                      <div style={{ fontWeight: '800', fontSize: '13.5px' }}>{viewKey}</div>
                      <div style={{ fontSize: '11.5px', color: file ? '#0369a1' : '#64748b', marginTop: '5px', wordBreak: 'break-all' }}>
                        {file ? `✓ ${file.name}` : '+ Select clip'}
                      </div>
                      <input
                        type="file"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            setErrorMsg('');
                            setSingleFiles((prev) => ({ ...prev, [viewKey]: f }));
                          }
                        }}
                        style={{ display: 'none' }}
                      />
                    </label>
                  );
                })}
              </div>

              <button
                onClick={handleRunSingleStudy}
                disabled={isRunning}
                style={{ width: '100%', marginTop: '14px', padding: '14px', borderRadius: '10px', border: 'none', backgroundColor: isRunning ? '#94a3b8' : '#0284c7', color: '#ffffff', fontWeight: '800', fontSize: '14.5px', cursor: isRunning ? 'not-allowed' : 'pointer' }}
              >
                {isRunning ? progressText : 'Evaluate LVDD Grade + LAP Status'}
              </button>
            </div>
          )}

          {/* TAB 3: ECHO AI TRAINING (Labeled Cohort Builder & Training Split Manager) */}
          {activeTab === 'training' && (
            <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '22px', marginBottom: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
                <div>
                  <h1 style={{ fontSize: '18.5px', fontWeight: '800', margin: 0 }}>Echo AI Training — Discovery Cohort Dataset Builder</h1>
                  <p style={{ fontSize: '12.5px', color: '#64748b', margin: '4px 0 0 0' }}>
                    Ingest labeled 5-view patient folders (e.g., 200 Grade I, 200 Grade II, 200 Grade III; 70% Discovery Split N=431) to prepare fine-tuning manifests.
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <label style={{ fontSize: '12px', fontWeight: '700', color: '#334155' }}>Cohort Class Label:</label>
                  <select
                    value={trainingCohortLabel}
                    onChange={(e) => setTrainingCohortLabel(e.target.value)}
                    style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12.5px', fontWeight: '700' }}
                  >
                    <option value="Auto-Detect from Folder Name">Auto-Detect from Folder Name</option>
                    <option value="Normal">Normal</option>
                    <option value="Grade I">Grade I</option>
                    <option value="Grade II">Grade II</option>
                    <option value="Grade III">Grade III</option>
                  </select>
                </div>
              </div>

              <div
                onClick={() => trainingFolderInputRef.current?.click()}
                style={{ border: '2px dashed #059669', backgroundColor: '#ecfdf5', borderRadius: '14px', padding: '24px', textAlign: 'center', cursor: 'pointer' }}
              >
                <div style={{ fontSize: '15.5px', fontWeight: '800', color: '#065f46' }}>
                  + Add Labeled Patient Folders to Echo AI Training Set
                </div>
                <div style={{ fontSize: '12px', color: '#047857', marginTop: '4px' }}>
                  Automatically verifies 5-view completeness (PLAX, PSAX, A4C, A2C, A3C) and assigns ground-truth LVDD class labels
                </div>
                <input
                  ref={trainingFolderInputRef}
                  type="file"
                  webkitdirectory="true"
                  directory="true"
                  multiple
                  onChange={handleTrainingFolderSelect}
                  style={{ display: 'none' }}
                />
              </div>

              {trainingCohort.length > 0 && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginTop: '14px', padding: '10px 14px', backgroundColor: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0', fontSize: '12.5px' }}>
                    <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
                      <span><strong>Total Folders:</strong> {trainingCohort.length}</span>
                      <span><strong>Normal:</strong> {trainingCohort.filter((s) => s.label === 'Normal').length}</span>
                      <span><strong>Grade I:</strong> {trainingCohort.filter((s) => s.label === 'Grade I').length}</span>
                      <span><strong>Grade II:</strong> {trainingCohort.filter((s) => s.label === 'Grade II').length}</span>
                      <span><strong>Grade III:</strong> {trainingCohort.filter((s) => s.label === 'Grade III').length}</span>
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button
                        onClick={handleExportTrainingManifestCSV}
                        style={{ padding: '6px 12px', borderRadius: '8px', border: 'none', backgroundColor: '#059669', color: '#ffffff', fontWeight: '700', fontSize: '12px', cursor: 'pointer' }}
                      >
                        Export Training Manifest CSV
                      </button>
                      <button
                        onClick={() => setTrainingCohort([])}
                        style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', backgroundColor: '#ffffff', color: '#475569', fontSize: '12px', cursor: 'pointer' }}
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  <div style={{ marginTop: '12px', maxHeight: '300px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '12px' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                      <thead style={{ backgroundColor: '#f8fafc', position: 'sticky', top: 0 }}>
                        <tr style={{ textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                          <th style={{ padding: '9px 12px' }}>Study Folder</th>
                          <th style={{ padding: '9px 12px' }}>Assigned Class</th>
                          <th style={{ padding: '9px 12px' }}>5-View Completeness</th>
                        </tr>
                      </thead>
                      <tbody>
                        {trainingCohort.map((s) => (
                          <tr key={s.studyId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                            <td style={{ padding: '9px 12px', fontWeight: '700' }}>{s.studyId}</td>
                            <td style={{ padding: '9px 12px' }}>
                              <select
                                value={s.label}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setTrainingCohort((prev) => prev.map((x) => (x.studyId === s.studyId ? { ...x, label: val } : x)));
                                }}
                                style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', fontWeight: '700' }}
                              >
                                <option value="Unlabeled">Unlabeled</option>
                                <option value="Normal">Normal</option>
                                <option value="Grade I">Grade I</option>
                                <option value="Grade II">Grade II</option>
                                <option value="Grade III">Grade III</option>
                              </select>
                            </td>
                            <td style={{ padding: '9px 12px', color: s.viewCount === 5 ? '#059669' : '#d97706', fontWeight: '700' }}>
                              {REQUIRED_VIEWS.filter((v) => s.views[v]).join(', ')} ({s.viewCount}/5)
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {errorMsg && (
            <div style={{ backgroundColor: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', padding: '12px 16px', borderRadius: '10px', marginBottom: '16px', fontSize: '13px', fontWeight: '600' }}>
              {errorMsg}
            </div>
          )}

          {/* STUDY OUTPUT REPORT PANEL */}
          {selectedStudyResult?.result && activeTab !== 'training' && (
            <div style={{ backgroundColor: '#ffffff', border: '2px solid #10b981', borderRadius: '16px', padding: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
                <div>
                  <span style={{ fontSize: '11px', fontWeight: '800', color: '#065f46', textTransform: 'uppercase' }}>
                    EDF-AI Study Report: {selectedStudyResult.studyId}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginTop: '4px' }}>
                    <span style={{ fontSize: '26px', fontWeight: '900', color: '#065f46' }}>
                      {selectedStudyResult.result.lvdd_grade}
                    </span>
                    <span style={{ backgroundColor: selectedStudyResult.result.lap_status?.includes('Increased') ? '#fee2e2' : '#dcfce7', color: selectedStudyResult.result.lap_status?.includes('Increased') ? '#991b1b' : '#166534', padding: '4px 12px', borderRadius: '999px', fontSize: '12.5px', fontWeight: '800' }}>
                      LAP: {selectedStudyResult.result.lap_status}
                    </span>
                  </div>
                </div>

                <div style={{ backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', padding: '8px 12px', borderRadius: '10px', fontSize: '12px', fontWeight: '700', color: '#166534' }}>
                  DD Prob: {selectedStudyResult.result.diastolic_dysfunction_score} | LA Dilation Prob: {selectedStudyResult.result.la_dilation_score}
                  {selectedStudyResult.result.estimated_lvef !== null && selectedStudyResult.result.estimated_lvef !== undefined
                    ? ` | 2D LVEF: ${selectedStudyResult.result.estimated_lvef}%`
                    : ''}
                </div>
              </div>

              <p style={{ fontSize: '13px', color: '#334155', margin: '0 0 14px 0', lineHeight: '1.5' }}>
                {selectedStudyResult.result.justification}
              </p>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px' }}>
                {Object.entries(selectedStudyResult.result.views || {}).map(([vName, vData]) => (
                  <div key={vName} style={{ backgroundColor: '#f8fafc', borderRadius: '12px', padding: '10px', border: '1px solid #e2e8f0' }}>
                    <div style={{ fontWeight: '800', fontSize: '12.5px', marginBottom: '6px' }}>
                      {vName} ({vData.frames} frames)
                    </div>
                    {vData.preview_jpeg && (
                      <img src={vData.preview_jpeg} alt={vName} style={{ width: '100%', borderRadius: '8px', marginBottom: '6px' }} />
                    )}
                    <div style={{ fontSize: '11.5px', color: '#334155', lineHeight: '1.45' }}>
                      <div><strong>Early Diastolic Recoil:</strong> {vData.biomarkers?.recoil_slope} px/fr</div>
                      <div><strong>Emptying Fraction:</strong> {vData.biomarkers?.emptying_fraction}%</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT SIDE BANNER: 1) ALL NON-DOPPLER QUANTIFYING PARAMETERS & 2) ASE 2025 DOPPLER + FLOWCHART */}
        <aside style={{ position: 'sticky', top: '16px', backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '16px', padding: '16px', boxShadow: '0 4px 12px rgba(15, 23, 42, 0.05)' }}>
          {/* Banner Switcher Tabs */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', backgroundColor: '#f1f5f9', padding: '4px', borderRadius: '10px', marginBottom: '12px' }}>
            <button
              type="button"
              onClick={() => setSideBannerTab('non-doppler')}
              style={{
                padding: '8px 6px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: sideBannerTab === 'non-doppler' ? '#0284c7' : 'transparent',
                color: sideBannerTab === 'non-doppler' ? '#ffffff' : '#334155',
                fontWeight: '800',
                fontSize: '11.5px',
                cursor: 'pointer',
              }}
            >
              Non-Doppler Parameters ({NON_DOPPLER_PARAMETERS.length})
            </button>
            <button
              type="button"
              onClick={() => setSideBannerTab('doppler')}
              style={{
                padding: '8px 6px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: sideBannerTab === 'doppler' ? '#0284c7' : 'transparent',
                color: sideBannerTab === 'doppler' ? '#ffffff' : '#334155',
                fontWeight: '800',
                fontSize: '11.5px',
                cursor: 'pointer',
              }}
            >
              ASE 2025 Doppler ({ASE_2025_DOPPLER_PARAMETERS.length})
            </button>
          </div>

          <div style={{ maxHeight: 'calc(100vh - 145px)', overflowY: 'auto', paddingRight: '4px' }}>
            {/* BANNER A: ALL NON-DOPPLER QUANTIFYING PARAMETERS */}
            {sideBannerTab === 'non-doppler' && (
              <div>
                <div style={{ fontSize: '11.5px', color: '#475569', marginBottom: '10px', lineHeight: '1.4' }}>
                  Click any <strong>2D B-Mode / Speckle-Tracking / M-Mode</strong> quantifying parameter to view its Normal, Grade I, Grade II, Grade III ranges &amp; guideline source:
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {NON_DOPPLER_PARAMETERS.map((param) => {
                    const isOpen = Boolean(openParamIds[param.id]);
                    return (
                      <div key={param.id} style={{ border: '1px solid #cbd5e1', borderRadius: '10px', overflow: 'hidden', backgroundColor: '#ffffff' }}>
                        <button
                          type="button"
                          onClick={() => toggleParamAccordion(param.id)}
                          style={{
                            width: '100%',
                            padding: '10px 12px',
                            backgroundColor: isOpen ? '#f0f9ff' : '#f8fafc',
                            border: 'none',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '8px',
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          <div>
                            <div style={{ fontSize: '12px', fontWeight: '800', color: '#0f172a' }}>{param.name}</div>
                            <div style={{ fontSize: '10.5px', color: '#0284c7', fontWeight: '700', marginTop: '2px' }}>{param.view}</div>
                          </div>
                          <span style={{ fontSize: '13px', fontWeight: '800', color: '#0284c7' }}>{isOpen ? '▾' : '▸'}</span>
                        </button>

                        {isOpen && (
                          <div style={{ padding: '10px 12px', borderTop: '1px solid #e2e8f0', backgroundColor: '#ffffff' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px' }}>
                              <tbody>
                                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                  <td style={{ padding: '5px 4px', fontWeight: '800', color: '#059669', width: '92px' }}>Normal Range</td>
                                  <td style={{ padding: '5px 4px', color: '#0f172a', fontWeight: '600' }}>{param.normal}</td>
                                </tr>
                                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                  <td style={{ padding: '5px 4px', fontWeight: '800', color: '#0284c7' }}>Grade I</td>
                                  <td style={{ padding: '5px 4px', color: '#334155' }}>{param.grade1}</td>
                                </tr>
                                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                  <td style={{ padding: '5px 4px', fontWeight: '800', color: '#d97706' }}>Grade II</td>
                                  <td style={{ padding: '5px 4px', color: '#334155' }}>{param.grade2}</td>
                                </tr>
                                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                  <td style={{ padding: '5px 4px', fontWeight: '800', color: '#dc2626' }}>Grade III</td>
                                  <td style={{ padding: '5px 4px', color: '#334155' }}>{param.grade3}</td>
                                </tr>
                                <tr>
                                  <td style={{ padding: '6px 4px 2px 4px', fontWeight: '800', color: '#475569', verticalAlign: 'top' }}>Source &amp; Year</td>
                                  <td style={{ padding: '6px 4px 2px 4px', color: '#475569', fontStyle: 'italic', lineHeight: '1.35' }}>{param.source}</td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* BANNER B: ASE 2025 DOPPLER FLOWCHART + ALL DOPPLER PARAMETERS */}
            {sideBannerTab === 'doppler' && (
              <div>
                {/* ASE 2025 Diagnostic Algorithm Flowchart */}
                <div style={{ backgroundColor: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '10px', padding: '10px', marginBottom: '12px' }}>
                  <div style={{ fontSize: '11.5px', fontWeight: '800', color: '#0f172a', marginBottom: '6px' }}>
                    ASE 2025 LV Diastolic Function &amp; LAP Flowchart
                  </div>
                  <div style={{ fontSize: '10.5px', backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '6px', padding: '7px', marginBottom: '6px', lineHeight: '1.4' }}>
                    <strong>3 Primary Variables:</strong><br />
                    1. Septal e′ ≤6 or Lateral e′ ≤7 (Avg ≤6.5 cm/s)<br />
                    2. Septal E/e′ ≥15, Lateral ≥13 (Avg ≥14)<br />
                    3. TR Vmax ≥2.8 m/s (PASP ≥35 mmHg)
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px', fontSize: '10px', lineHeight: '1.35' }}>
                    <div style={{ backgroundColor: '#dcfce7', color: '#166534', padding: '6px', borderRadius: '6px', fontWeight: '700' }}>
                      All 3 Normal → Normal DF (Normal LAP)
                    </div>
                    <div style={{ backgroundColor: '#e0f2fe', color: '#075985', padding: '6px', borderRadius: '6px', fontWeight: '700' }}>
                      Reduced e′ only + E/A ≤0.8 → Grade I (Normal LAP)
                    </div>
                    <div style={{ backgroundColor: '#fef3c7', color: '#92400e', padding: '6px', borderRadius: '6px', fontWeight: '700' }}>
                      2 Abnormal or E/A &gt;0.8 → Check PV S/D ≤0.67, LARS ≤18%, LAVi &gt;34, IVRT ≤70ms
                    </div>
                    <div style={{ backgroundColor: '#fee2e2', color: '#991b1b', padding: '6px', borderRadius: '6px', fontWeight: '700' }}>
                      Increased LAP: E/A &lt;2 → Grade II • E/A ≥2 → Grade III
                    </div>
                  </div>
                </div>

                <div style={{ fontSize: '11.5px', color: '#475569', marginBottom: '8px' }}>
                  Click any <strong>ASE 2025 Doppler Parameter</strong> to view Normal, Grade I–III ranges &amp; source:
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {ASE_2025_DOPPLER_PARAMETERS.map((param) => {
                    const isOpen = Boolean(openParamIds[param.id]);
                    return (
                      <div key={param.id} style={{ border: '1px solid #cbd5e1', borderRadius: '10px', overflow: 'hidden', backgroundColor: '#ffffff' }}>
                        <button
                          type="button"
                          onClick={() => toggleParamAccordion(param.id)}
                          style={{
                            width: '100%',
                            padding: '10px 12px',
                            backgroundColor: isOpen ? '#f0f9ff' : '#f8fafc',
                            border: 'none',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '8px',
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          <div>
                            <div style={{ fontSize: '12px', fontWeight: '800', color: '#0f172a' }}>{param.name}</div>
                            <div style={{ fontSize: '10.5px', color: '#0284c7', fontWeight: '700', marginTop: '2px' }}>{param.view}</div>
                          </div>
                          <span style={{ fontSize: '13px', fontWeight: '800', color: '#0284c7' }}>{isOpen ? '▾' : '▸'}</span>
                        </button>

                        {isOpen && (
                          <div style={{ padding: '10px 12px', borderTop: '1px solid #e2e8f0', backgroundColor: '#ffffff' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px' }}>
                              <tbody>
                                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                  <td style={{ padding: '5px 4px', fontWeight: '800', color: '#059669', width: '92px' }}>Normal Range</td>
                                  <td style={{ padding: '5px 4px', color: '#0f172a', fontWeight: '600' }}>{param.normal}</td>
                                </tr>
                                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                  <td style={{ padding: '5px 4px', fontWeight: '800', color: '#0284c7' }}>Grade I</td>
                                  <td style={{ padding: '5px 4px', color: '#334155' }}>{param.grade1}</td>
                                </tr>
                                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                  <td style={{ padding: '5px 4px', fontWeight: '800', color: '#d97706' }}>Grade II</td>
                                  <td style={{ padding: '5px 4px', color: '#334155' }}>{param.grade2}</td>
                                </tr>
                                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                  <td style={{ padding: '5px 4px', fontWeight: '800', color: '#dc2626' }}>Grade III</td>
                                  <td style={{ padding: '5px 4px', color: '#334155' }}>{param.grade3}</td>
                                </tr>
                                <tr>
                                  <td style={{ padding: '6px 4px 2px 4px', fontWeight: '800', color: '#475569', verticalAlign: 'top' }}>Source &amp; Year</td>
                                  <td style={{ padding: '6px 4px 2px 4px', color: '#475569', fontStyle: 'italic', lineHeight: '1.35' }}>{param.source}</td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

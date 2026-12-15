'use client';

import React, { useState, useEffect, useRef } from 'react';

const STANDARD_VIEWS = ['PLAX', 'PSAX', 'A4C', 'A2C', 'A3C'];

const GRADE_OPTIONS = [
  { code: 'NDF', label: 'NORMAL DIASTOLIC FUNCTION (NDF)', short: 'NDF' },
  { code: 'G-1DD', label: 'GRADE-1 DIASTOLIC DYSFUNCTION (G-1DD)', short: 'G-1DD' },
  { code: 'G-2DD', label: 'GRADE-2 DIASTOLIC DYSFUNCTION (G-2DD)', short: 'G-2DD' },
  { code: 'G-3DD', label: 'GRADE-3 DIASTOLIC DYSFUNCTION (G-3DD)', short: 'G-3DD' },
];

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

function detectStrict5View(text) {
  const res = classifyClipFilename(text);
  return res.status === 'matched' ? res.view : null;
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
  const [activeNav, setActiveNav] = useState('multi');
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

  // Echo AI Training (N = 431) & Validation (N = 185) State
  const [cohortMode, setCohortMode] = useState('train');
  const [selectedGroundTruth, setSelectedGroundTruth] = useState(GRADE_OPTIONS[0].label);
  const [trainingStudies, setTrainingStudies] = useState([]);
  const [validationStudies, setValidationStudies] = useState([]);
  const [inspectedGrade, setInspectedGrade] = useState('G-1DD');
  const [validationResults, setValidationResults] = useState([]);
  const [persistedTrainedCount, setPersistedTrainedCount] = useState(0);

  // Inline Realistic Cohort Progress & Expandable Single-Patient View Inspector (for 50+ records)
  const [isLiveRunning, setIsLiveRunning] = useState(false);
  const [activePatientId, setActivePatientId] = useState('');
  const [expandedPatientIds, setExpandedPatientIds] = useState({});
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'DONE' | 'PROCESSING' | 'ERROR' | 'WAITING'
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const multiInputRef = useRef(null);
  const uniInputRef = useRef(null);
  const trainFolderRef = useRef(null);
  const valFolderRef = useRef(null);

  const backendUrl = process.env.NEXT_PUBLIC_ECHO_AI_URL || 'http://localhost:8000/analyze-study';
  const backendBase = backendUrl.replace(/\/analyze-study\/?$/, '');

  useEffect(() => {
    fetch(`${backendBase}/training-status`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.total_trained_samples === 'number') {
          setPersistedTrainedCount(data.total_trained_samples);
        }
      })
      .catch(() => null);
  }, [backendBase]);

  // Live elapsed timer during cohort processing
  useEffect(() => {
    if (!isLiveRunning) return;
    const start = Date.now() - elapsedSeconds * 1000;
    const timer = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - start) / 1000));
    }, 500);
    return () => clearInterval(timer);
  }, [isLiveRunning]);

  const toggleExpandPatient = (patientId) => {
    setExpandedPatientIds((prev) => ({
      ...prev,
      [patientId]: !prev[patientId],
    }));
  };

  const removeTrainingStudy = (patientId) => {
    setTrainingStudies((prev) => prev.filter((item) => item.patientId !== patientId));
  };

  const clearTrainingSubgroup = (gradeLabel) => {
    setTrainingStudies((prev) => prev.filter((item) => item.groundTruth !== gradeLabel));
  };

  const removeValidationStudy = (patientId) => {
    setValidationStudies((prev) => prev.filter((item) => item.patientId !== patientId));
    setValidationResults((prev) => prev.filter((row) => row.patientId !== patientId));
  };

  const removeBatchStudy = (patientId) => {
    setBatchStudies((prev) => prev.filter((item) => item.patientId !== patientId));
    setBatchResults((prev) => {
      const copy = { ...prev };
      delete copy[patientId];
      return copy;
    });
  };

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
    e.target.value = '';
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
    e.target.value = '';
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

  const parseMultiPatientFolders = (fileList, assignedGT) => {
    const grouped = {};

    for (const file of fileList) {
      const relPath = file.webkitRelativePath || file.name;
      const parts = relPath.split('/').filter(Boolean);

      let patientId = 'Patient_01';
      if (parts.length >= 3) {
        const parentDir = parts[parts.length - 2];
        const grandParentDir = parts[parts.length - 3];
        patientId = detectStrict5View(parentDir) ? grandParentDir : parentDir;
      } else if (parts.length === 2) {
        patientId = parts[0];
      }

      if (!grouped[patientId]) grouped[patientId] = [];
      grouped[patientId].push(file);
    }

    return Object.entries(grouped).map(([patientId, pFiles]) => {
      const viewFiles = {};
      const unassigned2DFiles = [];

      for (const f of pFiles) {
        const relPath = f.webkitRelativePath || f.name;
        const lowerName = f.name.toLowerCase();

        if (lowerName.startsWith('.') || lowerName.endsWith('.json') || lowerName.endsWith('.txt') || lowerName.endsWith('.csv')) {
          continue;
        }
        if (DOPPLER_MMODE_RE.test(relPath)) {
          continue;
        }

        const matchedView = detectStrict5View(f.name) || detectStrict5View(relPath);
        if (matchedView) {
          if (!viewFiles[matchedView] || f.size > viewFiles[matchedView].size) {
            viewFiles[matchedView] = f;
          }
        } else {
          unassigned2DFiles.push(f);
        }
      }

      unassigned2DFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      for (const f of unassigned2DFiles) {
        const nextMissingView = STANDARD_VIEWS.find((v) => !viewFiles[v]);
        if (!nextMissingView) break;
        viewFiles[nextMissingView] = f;
      }

      const viewAuditString = STANDARD_VIEWS.map((v) => (viewFiles[v] ? v : `${v}-MISSING`)).join(', ');
      const availableCount = STANDARD_VIEWS.filter((v) => Boolean(viewFiles[v])).length;

      return {
        patientId,
        groundTruth: assignedGT,
        viewFiles,
        availableCount,
        viewAuditString,
        overallStatus: 'WAITING', // 'WAITING' | 'PROCESSING' | 'DONE' | 'ERROR'
        viewStatuses: STANDARD_VIEWS.reduce((acc, v) => {
          acc[v] = viewFiles[v] ? 'WAITING' : 'MISSING';
          return acc;
        }, {}),
        viewErrors: {},
        trained: false,
        confidenceScore: '—',
      };
    });
  };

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

  const runBatchTraining = async () => {
    const queue = trainingStudies.filter((s) => !s.trained);
    const targets = queue.length > 0 ? queue : trainingStudies;
    if (!targets.length) return;

    setElapsedSeconds(0);
    setIsLiveRunning(true);

    for (let i = 0; i < targets.length; i++) {
      const study = targets[i];
      setActivePatientId(study.patientId);

      // Mark active patient as PROCESSING and set each available view to PROCESSING
      setTrainingStudies((prev) =>
        prev.map((item) => {
          if (item.patientId !== study.patientId) return item;
          const procViews = {};
          STANDARD_VIEWS.forEach((v) => {
            procViews[v] = item.viewFiles[v] ? 'PROCESSING' : 'MISSING';
          });
          return { ...item, overallStatus: 'PROCESSING', viewStatuses: procViews };
        })
      );

      const formData = new FormData();
      formData.append('patient_id', study.patientId);
      formData.append('ground_truth', study.groundTruth);

      STANDARD_VIEWS.forEach((v) => {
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
        if (!res.ok) throw new Error(`Backend HTTP ${res.status}`);
        const data = await res.json();

        const updatedStatuses = {};
        let hasAnyError = false;
        let completedAny = false;

        STANDARD_VIEWS.forEach((v) => {
          const backendSt = data?.per_view_status?.[v];
          if (!study.viewFiles[v]) {
            updatedStatuses[v] = 'MISSING';
          } else if (backendSt === 'COMPLETED') {
            updatedStatuses[v] = 'COMPLETED';
            completedAny = true;
          } else {
            updatedStatuses[v] = 'ERROR';
            hasAnyError = true;
          }
        });

        if (data?.training_summary?.total_trained) {
          setPersistedTrainedCount(data.training_summary.total_trained);
        }

        setTrainingStudies((prev) =>
          prev.map((item) =>
            item.patientId === study.patientId
              ? {
                  ...item,
                  overallStatus: hasAnyError && !completedAny ? 'ERROR' : 'DONE',
                  viewStatuses: updatedStatuses,
                  viewErrors: data?.per_view_errors || {},
                  trained: completedAny,
                  confidenceScore: data.ai_confidence_out_of_5 || '—',
                }
              : item
          )
        );
      } catch (err) {
        const errStatuses = {};
        const errReasons = {};
        STANDARD_VIEWS.forEach((v) => {
          if (study.viewFiles[v]) {
            errStatuses[v] = 'ERROR';
            errReasons[v] = err.message;
          } else {
            errStatuses[v] = 'MISSING';
          }
        });
        setTrainingStudies((prev) =>
          prev.map((item) =>
            item.patientId === study.patientId
              ? {
                  ...item,
                  overallStatus: 'ERROR',
                  viewStatuses: errStatuses,
                  viewErrors: errReasons,
                  trained: false,
                }
              : item
          )
        );
      }
    }

    setActivePatientId('');
    setIsLiveRunning(false);
  };

  const runBatchValidation = async () => {
    if (!validationStudies.length) return;
    setElapsedSeconds(0);
    setIsLiveRunning(true);

    const outRows = [];
    for (let i = 0; i < validationStudies.length; i++) {
      const study = validationStudies[i];
      setActivePatientId(study.patientId);

      setValidationStudies((prev) =>
        prev.map((item) => {
          if (item.patientId !== study.patientId) return item;
          const procViews = {};
          STANDARD_VIEWS.forEach((v) => {
            procViews[v] = item.viewFiles[v] ? 'PROCESSING' : 'MISSING';
          });
          return { ...item, overallStatus: 'PROCESSING', viewStatuses: procViews };
        })
      );

      const formData = new FormData();
      formData.append('patient_id', study.patientId);
      formData.append('ground_truth', study.groundTruth);
      STANDARD_VIEWS.forEach((v) => {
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
        if (!res.ok) throw new Error(`Backend HTTP ${res.status}`);
        const data = await res.json();

        const updatedStatuses = {};
        let completedAny = false;
        STANDARD_VIEWS.forEach((v) => {
          const st = data?.per_view_status?.[v];
          if (!study.viewFiles[v]) updatedStatuses[v] = 'MISSING';
          else if (st === 'COMPLETED') {
            updatedStatuses[v] = 'COMPLETED';
            completedAny = true;
          } else {
            updatedStatuses[v] = 'ERROR';
          }
        });

        setValidationStudies((prev) =>
          prev.map((item) =>
            item.patientId === study.patientId
              ? {
                  ...item,
                  overallStatus: completedAny ? 'DONE' : 'ERROR',
                  viewStatuses: updatedStatuses,
                  viewErrors: data?.per_view_errors || {},
                }
              : item
          )
        );

        outRows.push({
          patientId: study.patientId,
          groundTruth: data.ground_truth,
          aiPrediction: data.ai_prediction,
          confidenceScore: data.ai_confidence_out_of_5,
          isMatch: data.is_match,
          viewAudit: study.viewAuditString,
          viewStatuses: updatedStatuses,
          viewErrors: data?.per_view_errors || {},
        });
        setValidationResults([...outRows]);
      } catch (err) {
        const errStatuses = {};
        STANDARD_VIEWS.forEach((v) => {
          errStatuses[v] = study.viewFiles[v] ? 'ERROR' : 'MISSING';
        });
        setValidationStudies((prev) =>
          prev.map((item) =>
            item.patientId === study.patientId
              ? { ...item, overallStatus: 'ERROR', viewStatuses: errStatuses }
              : item
          )
        );

        outRows.push({
          patientId: study.patientId,
          groundTruth: study.groundTruth,
          aiPrediction: 'ERROR',
          confidenceScore: '0 / 5 Views (0%)',
          isMatch: false,
          viewAudit: study.viewAuditString,
          viewStatuses: errStatuses,
          viewErrors: {},
        });
        setValidationResults([...outRows]);
      }
    }

    setActivePatientId('');
    setIsLiveRunning(false);
  };

  // Compute Cohort Progress Telemetry Metrics (for active cohortMode)
  const activeCohortList = cohortMode === 'train' ? trainingStudies : validationStudies;
  const totalCohortPatients = activeCohortList.length;
  const doneCohortPatients = activeCohortList.filter((s) => s.overallStatus === 'DONE').length;
  const errorCohortPatients = activeCohortList.filter((s) => s.overallStatus === 'ERROR').length;
  const totalViewsAvailable = activeCohortList.reduce((sum, s) => sum + s.availableCount, 0);
  const completedViewsCount = activeCohortList.reduce(
    (sum, s) => sum + Object.values(s.viewStatuses).filter((st) => st === 'COMPLETED').length,
    0
  );
  const cohortPct = totalCohortPatients > 0 ? Math.round(((doneCohortPatients + errorCohortPatients) / totalCohortPatients) * 100) : 0;

  // Filtered Patient List (supports 50+ patients via Search & Status Filter)
  const filteredCohortStudies = activeCohortList.filter((st) => {
    const matchesSearch =
      !searchQuery.trim() ||
      st.patientId.toLowerCase().includes(searchQuery.toLowerCase()) ||
      st.groundTruth.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStatus = statusFilter === 'ALL' || st.overallStatus === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const countsByGrade = GRADE_OPTIONS.reduce((acc, g) => {
    acc[g.short] = trainingStudies.filter((s) => s.groundTruth === g.label).length;
    return acc;
  }, {});

  const inspectedGradeObj = GRADE_OPTIONS.find((g) => g.short === inspectedGrade) || GRADE_OPTIONS[0];
  const inspectedStudies = trainingStudies.filter((s) => s.groundTruth === inspectedGradeObj.label);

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

      <main
        style={{
          maxWidth: 1480,
          margin: '24px auto',
          padding: '0 24px',
          display: 'grid',
          gridTemplateColumns: activeNav === 'training' ? '1fr' : 'minmax(0, 1.85fr) minmax(360px, 1fr)',
          gap: 22,
          alignItems: 'start',
        }}
      >
        {activeNav === 'training' ? (
          <div style={{ display: 'grid', gridTemplateColumns: '350px minmax(0, 1fr)', gap: 22, alignItems: 'start' }}>
            {/* Left-Side Banner: Grade Subgroups (NDF, G-1DD, G-2DD, G-3DD) + Remove Option */}
            <aside style={{ backgroundColor: '#ffffff', borderRadius: 14, border: '1px solid #cbd5e1', padding: 18, boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#0f172a', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                Training Cohort Upload Tracker
              </div>
              <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
                Session Staged: <strong>{trainingStudies.length} / 431</strong> • Master Excel Rows: <strong>{persistedTrainedCount}</strong>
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

              <div style={{ marginTop: 18, borderTop: '1px solid #e2e8f0', paddingTop: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: '#0369a1' }}>
                    {inspectedGradeObj.short} Uploaded Studies ({inspectedStudies.length})
                  </div>
                  {inspectedStudies.length > 0 && (
                    <button
                      onClick={() => clearTrainingSubgroup(inspectedGradeObj.label)}
                      style={{
                        padding: '3px 8px',
                        borderRadius: 6,
                        border: '1px solid #fca5a5',
                        backgroundColor: '#fef2f2',
                        color: '#b91c1c',
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      Remove All {inspectedGradeObj.short}
                    </button>
                  )}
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
                        <div style={{ fontWeight: 700, color: '#0f172a', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <span style={{ wordBreak: 'break-all' }}>{st.patientId}</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                            <span style={{ fontSize: 10.5, fontWeight: 700, color: st.trained ? '#15803d' : '#0284c7' }}>
                              {st.trained ? 'TRAINED' : 'STAGED'}
                            </span>
                            <button
                              onClick={() => removeTrainingStudy(st.patientId)}
                              style={{
                                padding: '2px 7px',
                                borderRadius: 5,
                                border: '1px solid #fca5a5',
                                backgroundColor: '#fee2e2',
                                color: '#b91c1c',
                                fontSize: 11,
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                            >
                              Remove
                            </button>
                          </div>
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

            {/* Right-Side Cohort Engine Workspace */}
            <section style={{ backgroundColor: '#ffffff', borderRadius: 14, border: '1px solid #cbd5e1', padding: 24, boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}>
              {/* Header & Cohort Mode Switch */}
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, borderBottom: '1px solid #e2e8f0', paddingBottom: 16 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 21, fontWeight: 800, color: '#0f172a' }}>
                    {cohortMode === 'train'
                      ? `Echo AI Training — Discovery Set (N = 431 | Uploaded: ${trainingStudies.length} / 431)`
                      : `Echo AI Validation — Holdout Set (N = 185 | Uploaded: ${validationStudies.length} / 185)`}
                  </h2>
                  <p style={{ margin: '5px 0 0 0', fontSize: 13, color: '#475569' }}>
                    5-View Doppler-Free Engine (PLAX • PSAX • A4C • A2C • A3C) with live patient-level pipeline inspection and cumulative Excel sync.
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

              {/* Ground Truth Dropdown & Batch Folder Uploader */}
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
              {/* REALISTIC INLINE COHORT TELEMETRY & PROGRESS BAR (FOR 50+ STUDIES)  */}
              {/* =================================================================== */}
              {totalCohortPatients > 0 && (
                <div style={{ marginTop: 20, backgroundColor: '#f8fafc', borderRadius: 12, border: '1px solid #cbd5e1', padding: 18 }}>
                  {/* 4 Metric Tiles + Action Buttons */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                      <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 16px', minWidth: 110 }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>Patients</div>
                        <div style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', marginTop: 2 }}>
                          {doneCohortPatients} / {totalCohortPatients}
                        </div>
                      </div>

                      <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 16px', minWidth: 110 }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>5-Views Done</div>
                        <div style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', marginTop: 2 }}>
                          {completedViewsCount} / {totalViewsAvailable}
                        </div>
                      </div>

                      <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 16px', minWidth: 95 }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>Errors</div>
                        <div style={{ fontSize: 20, fontWeight: 800, color: errorCohortPatients > 0 ? '#dc2626' : '#0f172a', marginTop: 2 }}>
                          {errorCohortPatients}
                        </div>
                      </div>

                      <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 16px', minWidth: 95 }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>Elapsed</div>
                        <div style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', marginTop: 2 }}>
                          {elapsedSeconds}s
                        </div>
                      </div>
                    </div>

                    {/* Run & Export Actions */}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                      {cohortMode === 'train' && (
                        <a
                          href={`${backendBase}/download-training-excel`}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            padding: '11px 16px',
                            borderRadius: 8,
                            border: '1px solid #0284c7',
                            backgroundColor: '#ffffff',
                            color: '#0369a1',
                            fontWeight: 800,
                            fontSize: 13,
                            textDecoration: 'none',
                          }}
                        >
                          Download Master Excel (.csv)
                        </a>
                      )}
                      <button
                        onClick={cohortMode === 'train' ? runBatchTraining : runBatchValidation}
                        disabled={isLiveRunning}
                        style={{
                          padding: '11px 22px',
                          borderRadius: 8,
                          border: 'none',
                          backgroundColor: isLiveRunning ? '#94a3b8' : cohortMode === 'train' ? '#15803d' : '#0284c7',
                          color: '#ffffff',
                          fontWeight: 800,
                          fontSize: 13.5,
                          cursor: isLiveRunning ? 'not-allowed' : 'pointer',
                        }}
                      >
                        {isLiveRunning
                          ? 'Processing Cohort...'
                          : cohortMode === 'train'
                          ? `Train AI on Staged Samples (${trainingStudies.length})`
                          : `Evaluate Validation Samples (${validationStudies.length})`}
                      </button>
                    </div>
                  </div>

                  {/* Segmented Cohort Progress Bar (Green = Done, Blue = Processing, Red = Error, Gray = Waiting) */}
                  <div style={{ marginTop: 16 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 6 }}>
                      <span>Cohort progress</span>
                      <span>
                        {doneCohortPatients} of {totalCohortPatients} patients • {completedViewsCount} of {totalViewsAvailable} views • {cohortPct}% complete
                      </span>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(totalCohortPatients, 60)}, 1fr)`, gap: 3, height: 14, backgroundColor: '#e2e8f0', padding: 3, borderRadius: 7 }}>
                      {activeCohortList.slice(0, 60).map((st) => {
                        let segColor = '#cbd5e1'; // waiting
                        if (st.overallStatus === 'DONE') segColor = '#16a34a';
                        else if (st.overallStatus === 'PROCESSING') segColor = '#2563eb';
                        else if (st.overallStatus === 'ERROR') segColor = '#dc2626';
                        return <div key={st.patientId} title={`${st.patientId}: ${st.overallStatus}`} style={{ backgroundColor: segColor, borderRadius: 3 }} />;
                      })}
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, fontSize: 11.5, color: '#475569' }}>
                      <div style={{ display: 'flex', gap: 14 }}>
                        <span><span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 2, backgroundColor: '#16a34a', marginRight: 5 }} />done</span>
                        <span><span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 2, backgroundColor: '#2563eb', marginRight: 5 }} />processing</span>
                        <span><span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 2, backgroundColor: '#dc2626', marginRight: 5 }} />error</span>
                        <span><span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 2, backgroundColor: '#cbd5e1', marginRight: 5 }} />waiting</span>
                      </div>
                      <div style={{ fontWeight: 700, color: isLiveRunning ? '#1d4ed8' : '#475569' }}>
                        {isLiveRunning && activePatientId
                          ? `Now: Processing — ${activePatientId} (PLAX • PSAX • A4C • A2C • A3C)`
                          : 'Click any patient row below to expand 5-view status (✓ / ✕)'}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* =================================================================== */}
              {/* EXPANDABLE PATIENT ACCORDION LIST (SEARCH & FILTER FOR 50+ RECORDS) */}
              {/* =================================================================== */}
              {totalCohortPatients > 0 && (
                <div style={{ marginTop: 18 }}>
                  {/* Search & Status Filter Controls for 50+ Patients */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                    <input
                      type="text"
                      placeholder="Search patient ID or ground truth..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      style={{
                        padding: '8px 12px',
                        borderRadius: 8,
                        border: '1px solid #cbd5e1',
                        fontSize: 13,
                        minWidth: 250,
                      }}
                    />

                    <div style={{ display: 'flex', gap: 6 }}>
                      {['ALL', 'DONE', 'PROCESSING', 'ERROR', 'WAITING'].map((stKey) => (
                        <button
                          key={stKey}
                          onClick={() => setStatusFilter(stKey)}
                          style={{
                            padding: '6px 11px',
                            borderRadius: 7,
                            border: statusFilter === stKey ? '1px solid #0284c7' : '1px solid #cbd5e1',
                            backgroundColor: statusFilter === stKey ? '#e0f2fe' : '#ffffff',
                            color: statusFilter === stKey ? '#0369a1' : '#475569',
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          {stKey}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Expandable Patient Cards (Click to expand PLAX, PSAX, A4C, A2C, A3C with ✓ / ✕) */}
                  <div style={{ maxHeight: 540, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, paddingRight: 4 }}>
                    {filteredCohortStudies.map((st) => {
                      const isExpanded = Boolean(expandedPatientIds[st.patientId]);
                      const valRow = validationResults.find((r) => r.patientId === st.patientId);

                      let pillBg = '#f1f5f9';
                      let pillColor = '#475569';
                      let pillText = 'Waiting';
                      if (st.overallStatus === 'PROCESSING') {
                        pillBg = '#dbeafe';
                        pillColor = '#1d4ed8';
                        pillText = 'Processing...';
                      } else if (st.overallStatus === 'DONE') {
                        pillBg = '#dcfce7';
                        pillColor = '#15803d';
                        pillText = 'Done';
                      } else if (st.overallStatus === 'ERROR') {
                        pillBg = '#fee2e2';
                        pillColor = '#b91c1c';
                        pillText = 'Error';
                      }

                      return (
                        <div
                          key={st.patientId}
                          style={{
                            borderRadius: 11,
                            border: isExpanded ? '1.5px solid #0284c7' : '1px solid #cbd5e1',
                            backgroundColor: isExpanded ? '#f8fafc' : '#ffffff',
                            overflow: 'hidden',
                          }}
                        >
                          {/* Collapsed Patient Summary Row */}
                          <div
                            onClick={() => toggleExpandPatient(st.patientId)}
                            style={{
                              padding: '13px 16px',
                              display: 'flex',
                              flexWrap: 'wrap',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 12,
                              cursor: 'pointer',
                            }}
                          >
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontSize: 12, color: '#0284c7', fontWeight: 800 }}>
                                  {isExpanded ? '▼' : '▶'}
                                </span>
                                <span style={{ fontSize: 14.5, fontWeight: 800, color: '#0f172a' }}>
                                  {st.patientId}
                                </span>
                                <span style={{ fontSize: 12, fontWeight: 700, color: '#0369a1', backgroundColor: '#f0f9ff', padding: '2px 8px', borderRadius: 6 }}>
                                  GT: {st.groundTruth}
                                </span>
                              </div>
                              <div style={{ fontSize: 12, color: '#475569', marginTop: 4, paddingLeft: 18 }}>
                                {st.overallStatus === 'DONE' ? '✓ ' : ''}
                                5-View Echo Study ({st.availableCount}/5 views available) •{' '}
                                <span style={{ color: '#0284c7', fontWeight: 600 }}>
                                  {isExpanded ? 'click to hide' : 'click to inspect PLAX, PSAX, A4C, A2C, A3C'}
                                </span>
                                {st.trained && cohortMode === 'train' && (
                                  <strong style={{ marginLeft: 10, color: '#15803d' }}>
                                    • TRAINED ({st.confidenceScore})
                                  </strong>
                                )}
                                {valRow && cohortMode === 'validate' && (
                                  <strong style={{ marginLeft: 10, color: valRow.isMatch ? '#15803d' : '#b91c1c' }}>
                                    • AI: {valRow.aiPrediction} ({valRow.confidenceScore})
                                  </strong>
                                )}
                              </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }} onClick={(e) => e.stopPropagation()}>
                              <span
                                style={{
                                  padding: '5px 12px',
                                  borderRadius: 999,
                                  backgroundColor: pillBg,
                                  color: pillColor,
                                  fontWeight: 800,
                                  fontSize: 12,
                                }}
                              >
                                {pillText}
                              </span>

                              <button
                                onClick={() =>
                                  cohortMode === 'train'
                                    ? removeTrainingStudy(st.patientId)
                                    : removeValidationStudy(st.patientId)
                                }
                                disabled={isLiveRunning}
                                style={{
                                  padding: '5px 10px',
                                  borderRadius: 6,
                                  border: '1px solid #fca5a5',
                                  backgroundColor: '#fef2f2',
                                  color: '#b91c1c',
                                  fontSize: 11.5,
                                  fontWeight: 700,
                                  cursor: isLiveRunning ? 'not-allowed' : 'pointer',
                                }}
                              >
                                Remove
                              </button>
                            </div>
                          </div>

                          {/* Expanded Single-Patient View Pipeline (✓ Completed, ✕ Error, ⟳ Processing, — Missing) */}
                          {isExpanded && (
                            <div style={{ padding: '14px 18px', borderTop: '1px solid #e2e8f0', backgroundColor: '#ffffff' }}>
                              <div style={{ fontSize: 11.5, fontWeight: 800, color: '#475569', textTransform: 'uppercase', marginBottom: 10 }}>
                                5-View Acoustic Window Pipeline ({st.patientId})
                              </div>

                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10 }}>
                                {STANDARD_VIEWS.map((vName) => {
                                  const vSt = st.viewStatuses[vName] || 'MISSING';
                                  const vErr = st.viewErrors?.[vName];
                                  const fileName = st.viewFiles?.[vName]?.name || 'No file';

                                  let cardBg = '#f8fafc';
                                  let cardBorder = '#cbd5e1';
                                  let icon = '•';
                                  let iconColor = '#64748b';
                                  let statusText = 'Waiting';

                                  if (vSt === 'COMPLETED') {
                                    cardBg = '#f0fdf4';
                                    cardBorder = '#86efac';
                                    icon = '✓';
                                    iconColor = '#15803d';
                                    statusText = 'Completed';
                                  } else if (vSt === 'ERROR') {
                                    cardBg = '#fef2f2';
                                    cardBorder = '#fca5a5';
                                    icon = '✕';
                                    iconColor = '#dc2626';
                                    statusText = 'Error';
                                  } else if (vSt === 'PROCESSING') {
                                    cardBg = '#eff6ff';
                                    cardBorder = '#93c5fd';
                                    icon = '⟳';
                                    iconColor = '#1d4ed8';
                                    statusText = 'Processing...';
                                  } else if (vSt === 'MISSING') {
                                    cardBg = '#fffbeb';
                                    cardBorder = '#fde68a';
                                    icon = '—';
                                    iconColor = '#b45309';
                                    statusText = 'Missing';
                                  }

                                  return (
                                    <div
                                      key={vName}
                                      style={{
                                        padding: '10px 12px',
                                        borderRadius: 9,
                                        backgroundColor: cardBg,
                                        border: `1px solid ${cardBorder}`,
                                      }}
                                    >
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span style={{ fontWeight: 800, fontSize: 13, color: '#0f172a' }}>{vName}</span>
                                        <span style={{ fontWeight: 900, fontSize: 15, color: iconColor }}>{icon}</span>
                                      </div>
                                      <div style={{ fontSize: 11.5, fontWeight: 700, color: iconColor, marginTop: 3 }}>
                                        {statusText}
                                      </div>
                                      <div style={{ fontSize: 10.5, color: '#64748b', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={fileName}>
                                        {fileName}
                                      </div>
                                      {vErr && (
                                        <div style={{ fontSize: 10.5, color: '#b91c1c', marginTop: 4, fontWeight: 600 }}>
                                          {vErr}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Validation Output Summary Table (N = 185) */}
              {cohortMode === 'validate' && validationResults.length > 0 && (
                <div style={{ overflowX: 'auto', marginTop: 22 }}>
                  <h3 style={{ margin: '0 0 10px 0', fontSize: 15, fontWeight: 800, color: '#0f172a' }}>
                    Validation Cohort Classification Summary ({validationResults.length} Evaluated)
                  </h3>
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
            </section>
          </div>
        ) : (
          <>
            <div>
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
                          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                            <strong>{st.patientId}</strong>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <span style={{ fontSize: 12.5, color: '#475569' }}>
                                Total Clips: <strong>{st.totalRawFiles}</strong> • Matched 2D Views: <strong>{Object.keys(st.matchedViews).join(', ') || 'Auto-Detecting 2D DICOMs'}</strong> • Doppler/M-Mode Filtered: <strong>{st.skippedDopplerCount}</strong>
                              </span>
                              <button
                                onClick={() => removeBatchStudy(st.patientId)}
                                style={{
                                  padding: '4px 9px',
                                  borderRadius: 6,
                                  border: '1px solid #fca5a5',
                                  backgroundColor: '#fef2f2',
                                  color: '#b91c1c',
                                  fontSize: 11.5,
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                          {batchResults[st.patientId] && renderDiagnosticReport(batchResults[st.patientId], st.patientId)}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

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

                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            onClick={() => { setSingleStudy(null); setSingleResult(null); }}
                            style={{
                              padding: '10px 14px',
                              borderRadius: 8,
                              border: '1px solid #fca5a5',
                              backgroundColor: '#fef2f2',
                              color: '#b91c1c',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            Remove
                          </button>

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
                      </div>

                      {singleResult && renderDiagnosticReport(singleResult, singleStudy.patientId)}
                    </div>
                  )}
                </section>
              )}
            </div>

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
          </>
        )}
      </main>
    </div>
  );
}

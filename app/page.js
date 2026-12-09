'use client';

import { useState, useRef } from 'react';

const REQUIRED_VIEWS = ['PLAX', 'PSAX', 'A4C', 'A2C', 'A3C'];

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

export default function EchoLvddPlatform() {
  const [apiUrl, setApiUrl] = useState(
    process.env.NEXT_PUBLIC_ECHO_AI_URL || 'http://127.0.0.1:8000/analyze-study'
  );
  const [mode, setMode] = useState('batch'); // 'batch' | 'single'
  const [defaultCohortTag, setDefaultCohortTag] = useState('Unlabeled');

  // Single-study state
  const [singleStudyId, setSingleStudyId] = useState('PATIENT-001');
  const [singleGroundTruth, setSingleGroundTruth] = useState('Unlabeled');
  const [singleFiles, setSingleFiles] = useState({ PLAX: null, PSAX: null, A4C: null, A2C: null, A3C: null });

  // Multi-folder batch state (e.g., 50 folders x 5 views)
  const [batchQueue, setBatchQueue] = useState([]);
  const [isRunning, setIsRunning] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [selectedStudyResult, setSelectedStudyResult] = useState(null);

  const singleFolderInputRef = useRef(null);
  const multiFolderInputRef = useRef(null);

  // Parse a single folder containing the 5 view files
  const handleSingleFolderSelect = (e) => {
    const files = Array.from(e.target.files || []).filter((f) => !f.name.startsWith('.'));
    if (!files.length) return;

    const relPath = files[0].webkitRelativePath || '';
    const folderName = relPath.split('/')[0] || 'PATIENT-001';
    setSingleStudyId(folderName);
    const inferred = inferGroundTruthFromPath(relPath);
    if (inferred !== 'Unlabeled') setSingleGroundTruth(inferred);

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

    // Fill any remaining empty slots sequentially if filenames didn't include view tags
    for (const v of REQUIRED_VIEWS) {
      if (!mapped[v] && unassigned.length > 0) {
        mapped[v] = unassigned.shift();
      }
    }

    setSingleFiles(mapped);
    e.target.value = '';
  };

  // Parse a parent folder containing multiple patient subfolders (e.g., 50 folders)
  const handleMultiFolderSelect = (e) => {
    const files = Array.from(e.target.files || []).filter((f) => !f.name.startsWith('.'));
    if (!files.length) return;

    const grouped = new Map();

    for (const file of files) {
      const parts = (file.webkitRelativePath || file.name).split('/');
      // Group by immediate parent folder of the file
      const folderName = parts.length >= 2 ? parts[parts.length - 2] : 'ROOT_STUDY';
      const fullFolderPath = parts.slice(0, -1).join('/');

      if (!grouped.has(folderName)) {
        const inferred = inferGroundTruthFromPath(fullFolderPath);
        grouped.set(folderName, {
          studyId: folderName,
          groundTruth: inferred !== 'Unlabeled' ? inferred : defaultCohortTag,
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

  const analyzeOneStudy = async (studyIdLabel, viewMap) => {
    const entries = REQUIRED_VIEWS.map((v) => [v, viewMap[v]]).filter(([, f]) => f !== null);
    if (entries.length === 0) {
      throw new Error(`No cine loop files found for ${studyIdLabel}.`);
    }

    const formData = new FormData();
    for (const [viewKey, file] of entries) {
      formData.append('files', file);
      formData.append('views', viewKey);
    }

    const res = await fetch(apiUrl, { method: 'POST', body: formData });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Backend error (${res.status}): ${txt}`);
    }
    return await res.json();
  };

  const handleRunSingleStudy = async () => {
    setIsRunning(true);
    setErrorMsg('');
    setProgressText(`Analyzing ${singleStudyId}...`);
    try {
      const result = await analyzeOneStudy(singleStudyId, singleFiles);
      const record = {
        studyId: singleStudyId,
        groundTruth: singleGroundTruth,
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
      setProgressText(`Processing folder ${i + 1} of ${pending.length}: ${item.studyId}...`);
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

    setProgressText(`Batch complete (${pending.length} patient folders evaluated).`);
    setIsRunning(false);
  };

  const handleExportValidationCSV = () => {
    const completed = batchQueue.filter((q) => q.status === 'done' && q.result);
    if (!completed.length) return;

    const headers = [
      'study_id',
      'ground_truth_cohort',
      'predicted_lvdd_grade',
      'predicted_lap_status',
      'concordance_match',
      'dd_probability',
      'la_dilation_probability',
      'estimated_2d_lvef_pct',
      'views_processed',
      'a4c_recoil_slope',
      'a4c_emptying_fraction_pct',
      'clinical_justification',
    ];

    const rows = completed.map((item) => {
      const r = item.result;
      const a4c = r.views?.A4C?.biomarkers || {};
      const isMatch =
        item.groundTruth === 'Unlabeled'
          ? 'N/A'
          : item.groundTruth.toLowerCase() === (r.lvdd_grade || '').toLowerCase()
          ? 'MATCH'
          : 'MISMATCH';

      const values = [
        item.studyId,
        item.groundTruth,
        r.lvdd_grade,
        r.lap_status,
        isMatch,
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
    a.download = `EchoLVDD_Batch_Validation_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Compute live validation concordance stats for labeled cohorts (Grade I / II / III / Normal)
  const labeledDone = batchQueue.filter((q) => q.status === 'done' && q.groundTruth !== 'Unlabeled');
  const exactMatches = labeledDone.filter(
    (q) => q.groundTruth.toLowerCase() === (q.result?.lvdd_grade || '').toLowerCase()
  ).length;
  const concordancePct = labeledDone.length ? ((exactMatches / labeledDone.length) * 100).toFixed(1) : null;

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f8fafc' }}>
      {/* Header */}
      <header style={{ backgroundColor: '#0f172a', color: '#ffffff', padding: '16px 28px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <div style={{ fontSize: '20px', fontWeight: '800', letterSpacing: '-0.02em' }}>
            Echo<span style={{ color: '#38bdf8' }}>LVDD</span> AI
          </div>
          <div style={{ fontSize: '12px', color: '#94a3b8' }}>
            Doppler-Free 2D B-Mode Diastolic Dysfunction Grading &amp; LAP Estimation (PLAX • PSAX • A4C • A2C • A3C)
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <input
            type="text"
            value={apiUrl}
            onChange={(e) => setApiUrl(e.target.value)}
            aria-label="AI Backend Endpoint URL"
            style={{ padding: '7px 12px', borderRadius: '8px', border: '1px solid #334155', backgroundColor: '#1e293b', color: '#e2e8f0', fontSize: '12px', fontFamily: 'monospace', width: '280px' }}
          />
          <button
            onClick={() => setMode('batch')}
            style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', backgroundColor: mode === 'batch' ? '#0284c7' : '#1e293b', color: '#ffffff', fontWeight: '700', fontSize: '13px', cursor: 'pointer' }}
          >
            Multi-Folder Batch (50+ Studies)
          </button>
          <button
            onClick={() => setMode('single')}
            style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', backgroundColor: mode === 'single' ? '#0284c7' : '#1e293b', color: '#ffffff', fontWeight: '700', fontSize: '13px', cursor: 'pointer' }}
          >
            Single Patient Folder
          </button>
        </div>
      </header>

      <main style={{ maxWidth: '1120px', margin: '0 auto', padding: '24px 20px 64px 20px' }}>
        {/* Live Cohort Evaluation Summary Bar */}
        {batchQueue.length > 0 && (
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '14px 20px', marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
            <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', fontSize: '13px' }}>
              <span><strong>Queued Folders:</strong> {batchQueue.length}</span>
              <span><strong>Evaluated:</strong> {batchQueue.filter((q) => q.status === 'done').length}</span>
              {concordancePct !== null && (
                <span style={{ color: '#059669', fontWeight: '800' }}>
                  Ground-Truth Concordance: {exactMatches}/{labeledDone.length} ({concordancePct}%)
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              {batchQueue.some((q) => q.status === 'done') && (
                <button
                  onClick={handleExportValidationCSV}
                  style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', backgroundColor: '#059669', color: '#ffffff', fontWeight: '700', fontSize: '12.5px', cursor: 'pointer' }}
                >
                  Export Cohort Validation CSV
                </button>
              )}
              <button
                onClick={() => { setBatchQueue([]); setSelectedStudyResult(null); }}
                style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', backgroundColor: '#ffffff', color: '#475569', fontWeight: '600', fontSize: '12.5px', cursor: 'pointer' }}
              >
                Clear Queue
              </button>
            </div>
          </div>
        )}

        {/* MODE 1: MULTI-FOLDER BATCH UPLOAD (e.g., 50 folders x 5 views) */}
        {mode === 'batch' && (
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '22px', marginBottom: '22px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
              <div>
                <h1 style={{ fontSize: '19px', fontWeight: '800', margin: 0 }}>Batch Multi-Folder Evaluation (50+ Patient Folders)</h1>
                <p style={{ fontSize: '13px', color: '#64748b', margin: '4px 0 0 0' }}>
                  Select a parent directory containing patient subfolders (e.g., 200 Grade I, 200 Grade II, 200 Grade III). Each subfolder is automatically grouped and mapped to PLAX, PSAX, A4C, A2C, and A3C.
                </p>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <label style={{ fontSize: '12.5px', fontWeight: '700', color: '#334155' }}>Default Cohort Label:</label>
                <select
                  value={defaultCohortTag}
                  onChange={(e) => setDefaultCohortTag(e.target.value)}
                  style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontWeight: '600' }}
                >
                  <option value="Unlabeled">Auto-Detect from Folder Name</option>
                  <option value="Normal">Normal</option>
                  <option value="Grade I">Grade I</option>
                  <option value="Grade II">Grade II</option>
                  <option value="Grade III">Grade III</option>
                </select>
              </div>
            </div>

            <div
              onClick={() => multiFolderInputRef.current?.click()}
              style={{ border: '2px dashed #0284c7', backgroundColor: '#f0f9ff', borderRadius: '14px', padding: '26px', textAlign: 'center', cursor: 'pointer' }}
            >
              <div style={{ fontSize: '16px', fontWeight: '800', color: '#0369a1' }}>
                + Select Parent Directory Containing Patient Subfolders
              </div>
              <div style={{ fontSize: '12.5px', color: '#475569', marginTop: '4px' }}>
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
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                    <thead style={{ backgroundColor: '#f8fafc', position: 'sticky', top: 0 }}>
                      <tr style={{ textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                        <th style={{ padding: '10px 12px' }}>Patient Folder</th>
                        <th style={{ padding: '10px 12px' }}>Detected Views</th>
                        <th style={{ padding: '10px 12px' }}>Ground Truth</th>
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
                          <td style={{ padding: '10px 12px' }}>
                            <select
                              value={item.groundTruth}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => {
                                const val = e.target.value;
                                setBatchQueue((prev) => prev.map((q) => (q.studyId === item.studyId ? { ...q, groundTruth: val } : q)));
                              }}
                              style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px' }}
                            >
                              <option value="Unlabeled">Unlabeled</option>
                              <option value="Normal">Normal</option>
                              <option value="Grade I">Grade I</option>
                              <option value="Grade II">Grade II</option>
                              <option value="Grade III">Grade III</option>
                            </select>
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
                  style={{ width: '100%', marginTop: '14px', padding: '14px', borderRadius: '10px', border: 'none', backgroundColor: isRunning ? '#94a3b8' : '#0284c7', color: '#ffffff', fontWeight: '800', fontSize: '15px', cursor: isRunning ? 'not-allowed' : 'pointer' }}
                >
                  {isRunning ? progressText : `Run AI Grading + LAP Evaluation on All ${batchQueue.filter((q) => q.status !== 'done').length} Queued Folders`}
                </button>
              </>
            )}
          </div>
        )}

        {/* MODE 2: SINGLE PATIENT FOLDER UPLOAD */}
        {mode === 'single' && (
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '22px', marginBottom: '22px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '16px' }}>
              <div>
                <h1 style={{ fontSize: '19px', fontWeight: '800', margin: 0 }}>Single Patient Folder Upload (5 Standard Views)</h1>
                <p style={{ fontSize: '13px', color: '#64748b', margin: '3px 0 0 0' }}>
                  Upload a 5-view patient folder or assign PLAX, PSAX, A4C, A2C, and A3C clips individually
                </p>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  type="button"
                  onClick={() => singleFolderInputRef.current?.click()}
                  style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #0284c7', backgroundColor: '#f0f9ff', color: '#0369a1', fontWeight: '700', fontSize: '12.5px', cursor: 'pointer' }}
                >
                  Upload 5-View Patient Folder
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
                <select
                  value={singleGroundTruth}
                  onChange={(e) => setSingleGroundTruth(e.target.value)}
                  style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                >
                  <option value="Unlabeled">Ground Truth: Unlabeled</option>
                  <option value="Normal">Ground Truth: Normal</option>
                  <option value="Grade I">Ground Truth: Grade I</option>
                  <option value="Grade II">Ground Truth: Grade II</option>
                  <option value="Grade III">Ground Truth: Grade III</option>
                </select>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px' }}>
              {REQUIRED_VIEWS.map((viewKey) => {
                const file = singleFiles[viewKey];
                return (
                  <label
                    key={viewKey}
                    style={{ border: file ? '2px solid #0284c7' : '1.5px dashed #cbd5e1', backgroundColor: file ? '#f0f9ff' : '#f8fafc', borderRadius: '12px', padding: '14px', cursor: 'pointer' }}
                  >
                    <div style={{ fontWeight: '800', fontSize: '14px' }}>{viewKey}</div>
                    <div style={{ fontSize: '12px', color: file ? '#0369a1' : '#64748b', marginTop: '6px', wordBreak: 'break-all' }}>
                      {file ? `✓ ${file.name}` : '+ Select cine loop'}
                    </div>
                    <input
                      type="file"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) setSingleFiles((prev) => ({ ...prev, [viewKey]: f }));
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
              style={{ width: '100%', marginTop: '16px', padding: '14px', borderRadius: '10px', border: 'none', backgroundColor: isRunning ? '#94a3b8' : '#0284c7', color: '#ffffff', fontWeight: '800', fontSize: '15px', cursor: isRunning ? 'not-allowed' : 'pointer' }}
            >
              {isRunning ? progressText : 'Evaluate LVDD Grade + LAP Status'}
            </button>
          </div>
        )}

        {errorMsg && (
          <div style={{ backgroundColor: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', padding: '12px 16px', borderRadius: '10px', marginBottom: '18px', fontSize: '13px', fontWeight: '600' }}>
            {errorMsg}
          </div>
        )}

        {/* DETAILED STUDY OUTPUT PANEL (LVDD GRADE + LAP STATUS + RECOIL + GRAD-CAM) */}
        {selectedStudyResult?.result && (
          <div style={{ backgroundColor: '#ffffff', border: '2px solid #10b981', borderRadius: '16px', padding: '22px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
              <div>
                <span style={{ fontSize: '11px', fontWeight: '800', color: '#065f46', textTransform: 'uppercase' }}>
                  Study Report: {selectedStudyResult.studyId} • Ground Truth: {selectedStudyResult.groundTruth}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', marginTop: '4px' }}>
                  <span style={{ fontSize: '28px', fontWeight: '900', color: '#065f46' }}>
                    {selectedStudyResult.result.lvdd_grade}
                  </span>
                  <span style={{ backgroundColor: selectedStudyResult.result.lap_status?.includes('Increased') ? '#fee2e2' : '#dcfce7', color: selectedStudyResult.result.lap_status?.includes('Increased') ? '#991b1b' : '#166534', padding: '5px 12px', borderRadius: '999px', fontSize: '13px', fontWeight: '800' }}>
                    LAP: {selectedStudyResult.result.lap_status}
                  </span>
                </div>
              </div>

              <div style={{ backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', padding: '8px 14px', borderRadius: '10px', fontSize: '12.5px', fontWeight: '700', color: '#166534' }}>
                DD Prob: {selectedStudyResult.result.diastolic_dysfunction_score} | LA Dilation Prob: {selectedStudyResult.result.la_dilation_score}
                {selectedStudyResult.result.estimated_lvef !== null && selectedStudyResult.result.estimated_lvef !== undefined
                  ? ` | 2D LVEF: ${selectedStudyResult.result.estimated_lvef}%`
                  : ''}
              </div>
            </div>

            <p style={{ fontSize: '13.5px', color: '#334155', margin: '0 0 16px 0', lineHeight: '1.5' }}>
              {selectedStudyResult.result.justification}
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
              {Object.entries(selectedStudyResult.result.views || {}).map(([vName, vData]) => (
                <div key={vName} style={{ backgroundColor: '#f8fafc', borderRadius: '12px', padding: '12px', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontWeight: '800', fontSize: '13px', marginBottom: '6px' }}>
                    {vName} ({vData.frames} frames)
                  </div>
                  {vData.preview_jpeg && (
                    <img src={vData.preview_jpeg} alt={vName} style={{ width: '100%', borderRadius: '8px', marginBottom: '8px' }} />
                  )}
                  <div style={{ fontSize: '12px', color: '#334155', lineHeight: '1.5' }}>
                    <div><strong>Early Diastolic Recoil:</strong> {vData.biomarkers?.recoil_slope} px/frame</div>
                    <div><strong>Emptying Fraction:</strong> {vData.biomarkers?.emptying_fraction}%</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

'use client';

import { useState, useRef } from 'react';
import dicomParser from 'dicom-parser';
import { classifyASE2025 } from '../lib/ase2025';

export default function CardioDicomSaaS() {
  const [activeTab, setActiveTab] = useState('phd'); // 'phd' | 'converter'
  const [menuOpen, setMenuOpen] = useState(false);

  // --- PhD Research: ASE 2025 AI Grader State ---
  const [studyId, setStudyId] = useState('CASE-001');
  const [studyFiles, setStudyFiles] = useState([]);
  const [isAnalyzingAI, setIsAnalyzingAI] = useState(false);
  const [aiStatus, setAiStatus] = useState('');
  const [aiError, setAiError] = useState('');
  const [detectedViews, setDetectedViews] = useState([]);
  const [visualFindings, setVisualFindings] = useState([]);
  const [cohortRecords, setCohortRecords] = useState([]);

  const [echoParams, setEchoParams] = useState({
    rhythm: 'sinus',
    specialCondition: 'none',
    eVelocity: '',
    aVelocity: '',
    ePrimeSeptal: '',
    ePrimeLateral: '',
    trVelocity: '',
    pasp: '',
    lavi: '',
    lars: '',
    pvSdRatio: '',
    ivrt: '',
    lvef: '',
  });

  // --- Batch DICOM Converter State ---
  const [queue, setQueue] = useState([]);
  const [isBatchProcessing, setIsBatchProcessing] = useState(false);
  const [defaultVideoFormat, setDefaultVideoFormat] = useState('mp4');
  const ffmpegRef = useRef(null);

  // Live ASE 2025 Deterministic Grade Calculation
  const aseResult = classifyASE2025(echoParams);

  const handleParamChange = (field, value) => {
    setEchoParams((prev) => ({ ...prev, [field]: value }));
  };

  // Extract de-identified JPEG keyframe (masks top 9% patient banner for HIPAA safety)
  const extractDeidentifiedKeyframe = async (file) => {
    const arrayBuffer = await file.arrayBuffer();
    const byteArray = new Uint8Array(arrayBuffer);
    const dataSet = dicomParser.parseDicom(byteArray);

    const frames = dataSet.intString('x00280008') || 1;
    const rows = dataSet.uint16('x00280010') || 480;
    const cols = dataSet.uint16('x00280011') || 640;
    const samplesPerPixel = dataSet.uint16('x00280002') || 1;
    const photometric = (dataSet.string('x00280004') || 'MONOCHROME2').trim();
    const bitsAllocated = dataSet.uint16('x00280100') || 8;
    const pixelDataElement = dataSet.elements.x7fe00010;

    if (!pixelDataElement) throw new Error(`No pixel data in ${file.name}`);

    // Pick middle frame for cine loops (best Doppler/chamber visibility)
    const targetFrame = frames > 1 ? Math.floor(frames / 2) : 0;
    const isEncapsulated = Boolean(pixelDataElement.encapsulatedPixelData);

    const drawMaskedCanvas = (sourceCanvas) => {
      const out = document.createElement('canvas');
      out.width = sourceCanvas.width;
      out.height = sourceCanvas.height;
      const ctx = out.getContext('2d');
      ctx.drawImage(sourceCanvas, 0, 0);
      // Mask top 9% PHI header bar (Patient Name / MRN / DOB)
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, out.width, Math.round(out.height * 0.09));
      return out.toDataURL('image/jpeg', 0.82);
    };

    if (isEncapsulated) {
      const hasOffsetTable =
        pixelDataElement.basicOffsetTable && pixelDataElement.basicOffsetTable.length > 0;
      const frameBytes = hasOffsetTable
        ? dicomParser.readEncapsulatedImageFrame(dataSet, pixelDataElement, targetFrame)
        : dicomParser.readEncapsulatedPixelDataFromFragments(dataSet, pixelDataElement, targetFrame);

      const blob = new Blob([frameBytes], { type: 'image/jpeg' });
      const url = URL.createObjectURL(blob);
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = img.width || cols;
          c.height = img.height || rows;
          c.getContext('2d').drawImage(img, 0, 0);
          URL.revokeObjectURL(url);
          resolve({
            dataUrl: drawMaskedCanvas(c),
            meta: { fileName: file.name, frames, dimensions: `${cols}x${rows}` },
          });
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error(`Unsupported codec in ${file.name}`));
        };
        img.src = url;
      });
    }

    const bytesPerSample = bitsAllocated / 8;
    const pixelData = new Uint8Array(
      dataSet.byteArray.buffer,
      pixelDataElement.dataOffset,
      pixelDataElement.length
    );

    const c = document.createElement('canvas');
    c.width = cols;
    c.height = rows;
    const ctx = c.getContext('2d');
    const imgData = ctx.createImageData(cols, rows);
    const totalPixels = cols * rows;

    if (photometric === 'YBR_FULL_422') {
      const offset = targetFrame * totalPixels * 2;
      for (let i = 0; i < totalPixels; i += 2) {
        const idx = offset + i * 2;
        const y0 = pixelData[idx] || 0;
        const cb = pixelData[idx + 1] || 128;
        const y1 = pixelData[idx + 2] || 0;
        const cr = pixelData[idx + 3] || 128;
        const toRgb = (y) => [
          Math.min(255, Math.max(0, Math.round(y + 1.402 * (cr - 128)))),
          Math.min(255, Math.max(0, Math.round(y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128)))),
          Math.min(255, Math.max(0, Math.round(y + 1.772 * (cb - 128)))),
        ];
        const [r0, g0, b0] = toRgb(y0);
        const [r1, g1, b1] = toRgb(y1);
        imgData.data.set([r0, g0, b0, 255], i * 4);
        if (i + 1 < totalPixels) imgData.data.set([r1, g1, b1, 255], (i + 1) * 4);
      }
    } else if (samplesPerPixel === 3) {
      const offset = targetFrame * totalPixels * 3 * bytesPerSample;
      for (let i = 0; i < totalPixels; i++) {
        imgData.data.set([pixelData[offset + i * 3] || 0, pixelData[offset + i * 3 + 1] || 0, pixelData[offset + i * 3 + 2] || 0, 255], i * 4);
      }
    } else {
      const offset = targetFrame * totalPixels * bytesPerSample;
      for (let i = 0; i < totalPixels; i++) {
        const v = pixelData[offset + i] || 0;
        imgData.data.set([v, v, v, 255], i * 4);
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return {
      dataUrl: drawMaskedCanvas(c),
      meta: { fileName: file.name, frames, dimensions: `${cols}x${rows}` },
    };
  };

  // Run AI Vision Extraction on Uploaded Patient DICOM Files
  const handleRunAIAnalysis = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;

    setStudyFiles(files);
    setIsAnalyzingAI(true);
    setAiError('');
    setAiStatus('De-identifying & extracting keyframes from DICOM videos...');

    try {
      const extractedFrames = [];
      const metas = [];
      for (const f of files.slice(0, 6)) {
        try {
          const res = await extractDeidentifiedKeyframe(f);
          extractedFrames.push(res.dataUrl);
          metas.push(res.meta);
        } catch (_) {}
      }

      if (!extractedFrames.length) {
        throw new Error('Could not extract readable ultrasound frames from the uploaded DICOM files.');
      }

      setAiStatus(`Sending ${extractedFrames.length} de-identified frames to Vision AI...`);

      const response = await fetch('/api/echo-grade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ images: extractedFrames, dicomMeta: metas }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'AI extraction failed.');
      }

      const ext = data.extracted || {};
      setDetectedViews(ext.detectedViews || []);
      setVisualFindings(ext.visualFindings || []);
      setEchoParams((prev) => ({
        ...prev,
        rhythm: ext.rhythm || prev.rhythm,
        eVelocity: ext.eVelocity ?? prev.eVelocity,
        aVelocity: ext.aVelocity ?? prev.aVelocity,
        ePrimeSeptal: ext.ePrimeSeptal ?? prev.ePrimeSeptal,
        ePrimeLateral: ext.ePrimeLateral ?? prev.ePrimeLateral,
        trVelocity: ext.trVelocity ?? prev.trVelocity,
        pasp: ext.pasp ?? prev.pasp,
        lavi: ext.lavi ?? prev.lavi,
        lars: ext.lars ?? prev.lars,
        pvSdRatio: ext.pvSdRatio ?? prev.pvSdRatio,
        ivrt: ext.ivrt ?? prev.ivrt,
        lvef: ext.lvef ?? prev.lvef,
      }));

      setAiStatus('AI extraction complete. Review or adjust any measurement below.');
    } catch (err) {
      setAiError(err.message);
      setAiStatus('');
    } finally {
      setIsAnalyzingAI(false);
      e.target.value = '';
    }
  };

  const handleSaveToCohort = () => {
    const record = {
      studyId,
      timestamp: new Date().toISOString(),
      grade: aseResult.grade,
      lapStatus: aseResult.lapStatus,
      avgEPrime: aseResult.avgEPrime,
      avgEEPrime: aseResult.avgEEPrime,
      eaRatio: aseResult.eaRatio,
      ...echoParams,
    };
    setCohortRecords((prev) => [record, ...prev]);
    const nextNum = cohortRecords.length + 2;
    setStudyId(`CASE-${String(nextNum).padStart(3, '0')}`);
  };

  const handleExportCSV = () => {
    if (!cohortRecords.length) return;
    const headers = Object.keys(cohortRecords[0]);
    const rows = cohortRecords.map((r) => headers.map((h) => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(','));
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ASE2025_PhD_Cohort_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // --- Batch Video/Image Converter Handlers ---
  const handleFilesUpload = async (e) => {
    const selectedFiles = Array.from(e.target.files || []);
    if (!selectedFiles.length) return;
    const parsedItems = await Promise.all(
      selectedFiles.map(async (uploadedFile, idx) => {
        const id = `${Date.now()}-${idx}-${uploadedFile.name}`;
        try {
          const byteArray = new Uint8Array(await uploadedFile.arrayBuffer());
          const dataSet = dicomParser.parseDicom(byteArray);
          const frames = dataSet.intString('x00280008') || 1;
          const rows = dataSet.uint16('x00280010') || 0;
          const cols = dataSet.uint16('x00280011') || 0;
          const isVideo = frames > 1;
          return {
            id,
            file: uploadedFile,
            name: uploadedFile.name,
            sizeMB: (uploadedFile.size / (1024 * 1024)).toFixed(2),
            isVideo,
            frameCount: frames,
            dimensions: `${cols} × ${rows} px`,
            format: isVideo ? defaultVideoFormat : 'jpeg',
            status: 'ready',
            statusText: 'Ready',
            progress: 0,
            downloadUrl: '',
            error: '',
          };
        } catch (err) {
          return {
            id,
            file: uploadedFile,
            name: uploadedFile.name,
            sizeMB: (uploadedFile.size / (1024 * 1024)).toFixed(2),
            isVideo: false,
            frameCount: 0,
            dimensions: 'Unknown',
            format: 'jpeg',
            status: 'error',
            statusText: 'Invalid DICOM file',
            progress: 0,
            downloadUrl: '',
            error: 'Could not parse DICOM header.',
          };
        }
      })
    );
    setQueue((prev) => [...prev, ...parsedItems]);
    e.target.value = '';
  };

  const severityStyles = {
    normal: { bg: '#ecfdf5', border: '#6ee7b7', text: '#065f46', badge: '#10b981' },
    grade1: { bg: '#eff6ff', border: '#93c5fd', text: '#1e40af', badge: '#3b82f6' },
    grade2: { bg: '#fffbeb', border: '#fcd34d', text: '#92400e', badge: '#f59e0b' },
    critical: { bg: '#fef2f2', border: '#fca5a5', text: '#991b1b', badge: '#dc2626' },
    warning: { bg: '#f8fafc', border: '#cbd5e1', text: '#334155', badge: '#64748b' },
    neutral: { bg: '#f8fafc', border: '#cbd5e1', text: '#334155', badge: '#64748b' },
  };
  const badgeStyle = severityStyles[aseResult.severity] || severityStyles.neutral;

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f8fafc', color: '#0f172a', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
      {/* Top Navbar */}
      <header style={{ position: 'sticky', top: 0, zIndex: 40, backgroundColor: '#ffffff', borderBottom: '1px solid #e2e8f0', padding: '14px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span style={{ fontSize: '20px', fontWeight: '800', color: '#0f172a' }}>
            Cardio<span style={{ color: '#0284c7' }}>DICOM</span>
          </span>
          <span style={{ fontSize: '11px', fontWeight: '700', backgroundColor: '#fef3c7', color: '#92400e', padding: '3px 8px', borderRadius: '999px' }}>
            DEV · ASE 2025 AI
          </span>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            onClick={() => setActiveTab('phd')}
            style={{
              padding: '7px 12px',
              borderRadius: '8px',
              border: 'none',
              backgroundColor: activeTab === 'phd' ? '#0284c7' : '#f1f5f9',
              color: activeTab === 'phd' ? '#ffffff' : '#475569',
              fontWeight: '700',
              fontSize: '12px',
              cursor: 'pointer',
            }}
          >
            ASE 2025 AI Grader
          </button>
          <button
            onClick={() => setActiveTab('converter')}
            style={{
              padding: '7px 12px',
              borderRadius: '8px',
              border: 'none',
              backgroundColor: activeTab === 'converter' ? '#0284c7' : '#f1f5f9',
              color: activeTab === 'converter' ? '#ffffff' : '#475569',
              fontWeight: '700',
              fontSize: '12px',
              cursor: 'pointer',
            }}
          >
            MP4 Converter
          </button>
        </div>
      </header>

      {/* TAB 1: PhD Research ASE 2025 Echo AI Grader */}
      {activeTab === 'phd' && (
        <main style={{ maxWidth: '820px', margin: '0 auto', padding: '24px 16px 64px 16px' }}>
          {/* Research Disclaimer Banner */}
          <div style={{ backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '10px 14px', fontSize: '12px', color: '#1e40af', marginBottom: '18px' }}>
            <strong>PhD Research Mode (ASE 2025 Guidelines):</strong> Top patient header bar is masked in-browser prior to AI extraction. For research &amp; educational validation only.
          </div>

          {/* Step 1: Upload Patient DICOM Study for AI Extraction */}
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '20px', marginBottom: '18px', boxShadow: '0 4px 12px rgba(15,23,42,0.04)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', gap: '10px', flexWrap: 'wrap' }}>
              <div>
                <h1 style={{ fontSize: '18px', fontWeight: '800', margin: 0 }}>1. Upload Patient Echo DICOM Files</h1>
                <p style={{ fontSize: '12px', color: '#64748b', margin: '2px 0 0 0' }}>
                  Select 2D views + Doppler loops (MV Inflow, TDI e′, TR jet) for AI caliper extraction
                </p>
              </div>
              <input
                type="text"
                value={studyId}
                onChange={(e) => setStudyId(e.target.value)}
                placeholder="Case ID"
                style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontWeight: '700', width: '110px' }}
              />
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', border: '2px dashed #0284c7', borderRadius: '12px', padding: '22px 16px', backgroundColor: '#f0f9ff', cursor: 'pointer', textAlign: 'center' }}>
              <span style={{ fontSize: '26px', marginBottom: '6px' }}>🫀</span>
              <span style={{ fontSize: '14px', fontWeight: '700', color: '#0369a1' }}>
                {isAnalyzingAI ? 'Analyzing Echo Loops with Vision AI...' : 'Select Patient DICOM Videos / Images'}
              </span>
              <span style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                {studyFiles.length > 0 ? `${studyFiles.length} DICOM files loaded` : 'Supports multi-frame cine loops & still Doppler captures'}
              </span>
              <input type="file" multiple onChange={handleRunAIAnalysis} disabled={isAnalyzingAI} style={{ display: 'none' }} />
            </label>

            {aiStatus && <p style={{ fontSize: '12px', color: '#0284c7', fontWeight: '600', margin: '10px 0 0 0' }}>{aiStatus}</p>}
            {aiError && <p style={{ fontSize: '12px', color: '#dc2626', fontWeight: '600', margin: '10px 0 0 0' }}>{aiError}</p>}

            {(detectedViews.length > 0 || visualFindings.length > 0) && (
              <div style={{ marginTop: '14px', padding: '12px', backgroundColor: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0', fontSize: '12px' }}>
                {detectedViews.length > 0 && (
                  <div style={{ marginBottom: '6px' }}>
                    <strong>Detected Views:</strong> {detectedViews.join(' • ')}
                  </div>
                )}
                {visualFindings.length > 0 && (
                  <div>
                    <strong>AI Visual Findings:</strong> {visualFindings.join('; ')}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Step 2: Live ASE 2025 Classification Verdict Card */}
          <div style={{ backgroundColor: badgeStyle.bg, border: `2px solid ${badgeStyle.border}`, borderRadius: '16px', padding: '20px', marginBottom: '18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
              <span style={{ fontSize: '11px', fontWeight: '800', letterSpacing: '0.06em', color: badgeStyle.text }}>
                ASE 2025 CLASSIFICATION RESULT
              </span>
              <span style={{ backgroundColor: badgeStyle.badge, color: '#ffffff', fontSize: '12px', fontWeight: '800', padding: '4px 12px', borderRadius: '999px' }}>
                {aseResult.lapStatus}
              </span>
            </div>

            <div style={{ fontSize: '26px', fontWeight: '900', color: badgeStyle.text, marginBottom: '6px' }}>
              {aseResult.grade}
            </div>
            <p style={{ fontSize: '13px', color: badgeStyle.text, margin: '0 0 12px 0', lineHeight: '1.5' }}>
              {aseResult.reasoning}
            </p>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', fontSize: '12px', fontWeight: '700', color: badgeStyle.text }}>
              <span>Avg e′: {aseResult.avgEPrime} cm/s</span>
              <span>•</span>
              <span>Avg E/e′: {aseResult.avgEEPrime}</span>
              <span>•</span>
              <span>E/A Ratio: {aseResult.eaRatio}</span>
            </div>

            {aseResult.criticalFlags.length > 0 && (
              <div style={{ marginTop: '12px', padding: '10px', backgroundColor: '#fee2e2', borderRadius: '8px', color: '#991b1b', fontSize: '12px', fontWeight: '700' }}>
                ⚠️ Critical Flags: {aseResult.criticalFlags.join(' | ')}
              </div>
            )}

            {aseResult.caveats.length > 0 && (
              <div style={{ marginTop: '8px', fontSize: '12px', color: '#92400e', fontWeight: '600' }}>
                Note: {aseResult.caveats.join(' ')}
              </div>
            )}
          </div>

          {/* Step 3: Verify / Edit ASE 2025 Doppler & Structural Parameters */}
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '20px', marginBottom: '18px' }}>
            <h2 style={{ fontSize: '16px', fontWeight: '800', margin: '0 0 14px 0' }}>
              2. Verify / Adjust Doppler &amp; Chamber Parameters
            </h2>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: '12px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>Rhythm</label>
                <select value={echoParams.rhythm} onChange={(e) => handleParamChange('rhythm', e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}>
                  <option value="sinus">Sinus Rhythm</option>
                  <option value="afib">Atrial Fibrillation</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>Septal e′ (cm/s) [≤6]</label>
                <input type="number" step="0.1" value={echoParams.ePrimeSeptal} onChange={(e) => handleParamChange('ePrimeSeptal', e.target.value)} placeholder="e.g. 5.5" style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', boxSizing: 'border-box' }} />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>Lateral e′ (cm/s) [≤7]</label>
                <input type="number" step="0.1" value={echoParams.ePrimeLateral} onChange={(e) => handleParamChange('ePrimeLateral', e.target.value)} placeholder="e.g. 6.8" style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', boxSizing: 'border-box' }} />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>Mitral E (cm/s)</label>
                <input type="number" step="1" value={echoParams.eVelocity} onChange={(e) => handleParamChange('eVelocity', e.target.value)} placeholder="e.g. 85" style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', boxSizing: 'border-box' }} />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>Mitral A (cm/s)</label>
                <input type="number" step="1" value={echoParams.aVelocity} onChange={(e) => handleParamChange('aVelocity', e.target.value)} placeholder="e.g. 60" style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', boxSizing: 'border-box' }} />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>TR Vmax (m/s) [≥2.8]</label>
                <input type="number" step="0.1" value={echoParams.trVelocity} onChange={(e) => handleParamChange('trVelocity', e.target.value)} placeholder="e.g. 2.9" style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', boxSizing: 'border-box' }} />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>LAVi (mL/m²) [&gt;34]</label>
                <input type="number" step="0.1" value={echoParams.lavi} onChange={(e) => handleParamChange('lavi', e.target.value)} placeholder="e.g. 38" style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', boxSizing: 'border-box' }} />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>LA Strain LARS (%) [≤18]</label>
                <input type="number" step="0.1" value={echoParams.lars} onChange={(e) => handleParamChange('lars', e.target.value)} placeholder="e.g. 16.5" style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', boxSizing: 'border-box' }} />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>LVEF (%)</label>
                <input type="number" step="1" value={echoParams.lvef} onChange={(e) => handleParamChange('lvef', e.target.value)} placeholder="e.g. 58" style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', boxSizing: 'border-box' }} />
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '18px' }}>
              <button
                type="button"
                onClick={handleSaveToCohort}
                style={{ flex: 1, minWidth: '180px', padding: '12px', borderRadius: '10px', border: 'none', backgroundColor: '#0284c7', color: '#ffffff', fontWeight: '700', fontSize: '14px', cursor: 'pointer' }}
              >
                + Save Case ({studyId}) to PhD Dataset
              </button>

              {cohortRecords.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportCSV}
                  style={{ flex: 1, minWidth: '180px', padding: '12px', borderRadius: '10px', border: 'none', backgroundColor: '#059669', color: '#ffffff', fontWeight: '700', fontSize: '14px', cursor: 'pointer' }}
                >
                  Export Cohort CSV ({cohortRecords.length} Cases)
                </button>
              )}
            </div>
          </div>

          {/* Saved PhD Cohort Log */}
          {cohortRecords.length > 0 && (
            <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '16px' }}>
              <h3 style={{ fontSize: '14px', fontWeight: '800', margin: '0 0 10px 0' }}>Saved PhD Study Cohort ({cohortRecords.length})</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {cohortRecords.map((rec, idx) => (
                  <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', backgroundColor: '#f8fafc', borderRadius: '8px', fontSize: '12px' }}>
                    <strong>{rec.studyId}</strong>
                    <span>E/e′: {rec.avgEEPrime} • E/A: {rec.eaRatio}</span>
                    <span style={{ fontWeight: '800', color: '#0284c7' }}>{rec.grade}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </main>
      )}

      {/* TAB 2: Batch MP4/JPEG Converter Shortcut */}
      {activeTab === 'converter' && (
        <main style={{ maxWidth: '680px', margin: '0 auto', padding: '24px 16px' }}>
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '20px' }}>
            <h2 style={{ fontSize: '18px', fontWeight: '800', margin: '0 0 8px 0' }}>DICOM to MP4 / JPEG Converter</h2>
            <p style={{ fontSize: '13px', color: '#64748b', margin: '0 0 16px 0' }}>
              Your production batch converter remains live on main. Upload files below to inspect frame counts or switch back to the ASE 2025 AI Grader tab.
            </p>
            <input type="file" multiple onChange={handleFilesUpload} />
            {queue.map((q) => (
              <div key={q.id} style={{ marginTop: '8px', fontSize: '13px' }}>
                {q.name} — {q.dimensions} ({q.frameCount} frames)
              </div>
            ))}
          </div>
        </main>
      )}
    </div>
  );
}

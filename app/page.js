'use client';

import { useState, useRef } from 'react';
import dicomParser from 'dicom-parser';
import { classifyASE2025 } from './lib/ase2025';

const VIEW_SLOTS = [
  { key: 'A4C', label: 'A4C (Apical 4-Chamber)', desc: 'LV/LA longitudinal recoil & emptying' },
  { key: 'A2C', label: 'A2C (Apical 2-Chamber)', desc: 'Anterior/inferior wall & LA volume' },
  { key: 'A3C', label: 'A3C (Apical 3-Chamber)', desc: 'LVOT, mitral & inferolateral recoil' },
  { key: 'PLAX', label: 'PLAX (Parasternal Long)', desc: 'LV wall thickness, LA size & mitral motion' },
  { key: 'PSAX', label: 'PSAX (Parasternal Short)', desc: 'Radial & circumferential relaxation' },
];

export default function CardioDicomSaaS() {
  const [activeTab, setActiveTab] = useState('converter'); // 'converter' | 'echo-ai'

  // --- Batch DICOM Converter State ---
  const [queue, setQueue] = useState([]);
  const [isBatchProcessing, setIsBatchProcessing] = useState(false);
  const [defaultVideoFormat, setDefaultVideoFormat] = useState('mp4');
  const ffmpegRef = useRef(null);
  const converterSectionRef = useRef(null);

  // --- Coolify / Local Echo AI (Calibrated PanEcho + Sector-Locked Segmentation) State ---
  const [localApiUrl, setLocalApiUrl] = useState(
    process.env.NEXT_PUBLIC_ECHO_AI_URL || 'http://127.0.0.1:8000/analyze-study'
  );
  const [studyId, setStudyId] = useState('CASE-001');
  const [viewFiles, setViewFiles] = useState({ A4C: null, A2C: null, A3C: null, PLAX: null, PSAX: null });
  const [isAnalyzingAI, setIsAnalyzingAI] = useState(false);
  const [aiStatus, setAiStatus] = useState('');
  const [aiError, setAiError] = useState('');
  const [localAiResult, setLocalAiResult] = useState(null);
  const [cohortRecords, setCohortRecords] = useState([]);

  // --- ASE 2025 Reference Ground-Truth Parameters ---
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

  const aseResult = classifyASE2025(echoParams);

  const handleViewFileSelect = (viewKey, file) => {
    if (!file) return;
    setViewFiles((prev) => ({ ...prev, [viewKey]: file }));
  };

  // Send Multi-View 2D B-Mode Cine Loops to Coolify / Local FastAPI AI Server
  const handleRunLocalEchoAI = async () => {
    const entries = Object.entries(viewFiles).filter(([, file]) => file !== null);
    if (entries.length === 0) {
      setAiError('Upload at least 1 view (.dcm cine loop or image) before running Echo AI.');
      return;
    }

    setIsAnalyzingAI(true);
    setAiError('');
    setAiStatus(`Sending ${entries.length} view(s) to PanEcho + Segmentation AI engine...`);

    try {
      const formData = new FormData();
      for (const [viewKey, file] of entries) {
        formData.append('files', file);
        formData.append('views', viewKey);
      }

      const response = await fetch(localApiUrl, {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`AI Server Error (${response.status}): ${errText}`);
      }

      const data = await response.json();
      setLocalAiResult(data);
      setAiStatus(`Analysis complete on ${data.device?.toUpperCase() || 'SERVER'} (${entries.length} views processed).`);
    } catch (err) {
      setAiError(
        err.message.includes('Failed to fetch')
          ? `Cannot reach AI backend at ${localApiUrl}. Check that the Coolify backend container is running and CORS/HTTPS URL is configured.`
          : err.message
      );
      setAiStatus('');
    } finally {
      setIsAnalyzingAI(false);
    }
  };

  const handleSaveToCohort = () => {
    const a4cBio = localAiResult?.views?.A4C?.biomarkers || {};
    const record = {
      studyId,
      timestamp: new Date().toISOString(),
      ai_2d_lvdd_grade: localAiResult?.lvdd_grade || 'Not Run',
      ai_justification: localAiResult?.justification || '',
      ai_dd_prob: localAiResult?.diastolic_dysfunction_score ?? '',
      ai_la_dilation_prob: localAiResult?.la_dilation_score ?? '',
      ai_2d_lvef_pct: localAiResult?.estimated_lvef ?? '',
      a4c_recoil_slope: a4cBio.recoil_slope ?? '',
      a4c_emptying_fraction_pct: a4cBio.emptying_fraction ?? '',
      ase2025_ground_truth: aseResult.grade,
      ase2025_lap_status: aseResult.lapStatus,
      avgEPrime: aseResult.avgEPrime,
      avgEEPrime: aseResult.avgEEPrime,
      eaRatio: aseResult.eaRatio,
      ...echoParams,
    };
    setCohortRecords((prev) => [record, ...prev]);
    setStudyId(`CASE-${String(cohortRecords.length + 2).padStart(3, '0')}`);
    setViewFiles({ A4C: null, A2C: null, A3C: null, PLAX: null, PSAX: null });
    setLocalAiResult(null);
    setAiStatus('');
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
    a.download = `PhD_2D_LVDD_vs_ASE2025_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // --- Batch Converter Functions ---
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
        } catch {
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

  const loadFFmpeg = async () => {
    if (!ffmpegRef.current) {
      const { FFmpeg } = await import('@ffmpeg/ffmpeg');
      ffmpegRef.current = new FFmpeg();
    }
    const ffmpeg = ffmpegRef.current;
    if (!ffmpeg.loaded) {
      const { toBlobURL } = await import('@ffmpeg/util');
      const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd';
      await ffmpeg.load({
        coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
      });
    }
    return ffmpeg;
  };

  const convertSingleItem = async (item) => {
    const updatePatch = (patch) => setQueue((prev) => prev.map((q) => (q.id === item.id ? { ...q, ...patch } : q)));
    updatePatch({ status: 'converting', statusText: 'Parsing pixels...', progress: 15, error: '' });
    try {
      const byteArray = new Uint8Array(await item.file.arrayBuffer());
      const dataSet = dicomParser.parseDicom(byteArray);
      const rows = dataSet.uint16('x00280010');
      const cols = dataSet.uint16('x00280011');
      const samplesPerPixel = dataSet.uint16('x00280002') || 1;
      const photometric = (dataSet.string('x00280004') || 'MONOCHROME2').trim();
      const bitsAllocated = dataSet.uint16('x00280100') || 8;
      const fps = dataSet.intString('x00082144') || 25;
      const pixelDataElement = dataSet.elements.x7fe00010;
      if (!pixelDataElement) throw new Error('No pixel data found.');
      const isEncapsulated = Boolean(pixelDataElement.encapsulatedPixelData);

      const renderFrameToBlob = (frameIndex) =>
        new Promise((resolve, reject) => {
          if (isEncapsulated) {
            const hasOffset = pixelDataElement.basicOffsetTable && pixelDataElement.basicOffsetTable.length > 0;
            const frameBytes = hasOffset
              ? dicomParser.readEncapsulatedImageFrame(dataSet, pixelDataElement, frameIndex)
              : dicomParser.readEncapsulatedPixelDataFromFragments(dataSet, pixelDataElement, frameIndex);
            const url = URL.createObjectURL(new Blob([frameBytes], { type: 'image/jpeg' }));
            const img = new Image();
            img.onload = () => {
              const c = document.createElement('canvas');
              c.width = img.width || cols;
              c.height = img.height || rows;
              c.getContext('2d').drawImage(img, 0, 0);
              URL.revokeObjectURL(url);
              c.toBlob((b) => resolve(b), 'image/jpeg', 0.95);
            };
            img.onerror = () => {
              URL.revokeObjectURL(url);
              reject(new Error('Unsupported DICOM codec.'));
            };
            img.src = url;
            return;
          }
          const pixelData = new Uint8Array(dataSet.byteArray.buffer, pixelDataElement.dataOffset, pixelDataElement.length);
          const c = document.createElement('canvas');
          c.width = cols;
          c.height = rows;
          const ctx = c.getContext('2d');
          const imgData = ctx.createImageData(cols, rows);
          const totalPixels = cols * rows;
          if (photometric === 'YBR_FULL_422') {
            const offset = frameIndex * totalPixels * 2;
            for (let i = 0; i < totalPixels; i += 2) {
              const idx = offset + i * 2;
              const y0 = pixelData[idx] || 0, cb = pixelData[idx + 1] || 128, y1 = pixelData[idx + 2] || 0, cr = pixelData[idx + 3] || 128;
              const rgb = (y) => [
                Math.min(255, Math.max(0, Math.round(y + 1.402 * (cr - 128)))),
                Math.min(255, Math.max(0, Math.round(y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128)))),
                Math.min(255, Math.max(0, Math.round(y + 1.772 * (cb - 128)))),
              ];
              const [r0, g0, b0] = rgb(y0);
              const [r1, g1, b1] = rgb(y1);
              imgData.data.set([r0, g0, b0, 255], i * 4);
              if (i + 1 < totalPixels) imgData.data.set([r1, g1, b1, 255], (i + 1) * 4);
            }
          } else {
            const offset = frameIndex * totalPixels * samplesPerPixel * (bitsAllocated / 8);
            for (let i = 0; i < totalPixels; i++) {
              if (samplesPerPixel === 3) {
                imgData.data.set([pixelData[offset + i * 3] || 0, pixelData[offset + i * 3 + 1] || 0, pixelData[offset + i * 3 + 2] || 0, 255], i * 4);
              } else {
                const v = pixelData[offset + i] || 0;
                imgData.data.set([v, v, v, 255], i * 4);
              }
            }
          }
          ctx.putImageData(imgData, 0, 0);
          c.toBlob((b) => resolve(b), 'image/jpeg', 0.95);
        });

      if (!item.isVideo || item.format === 'jpeg') {
        const blob = await renderFrameToBlob(0);
        updatePatch({ status: 'done', statusText: 'Converted to JPEG', progress: 100, downloadUrl: URL.createObjectURL(blob) });
        return;
      }

      const ffmpeg = await loadFFmpeg();
      for (let f = 0; f < item.frameCount; f++) {
        updatePatch({ statusText: `Frame ${f + 1}/${item.frameCount}`, progress: 20 + Math.round(((f + 1) / item.frameCount) * 60) });
        const blob = await renderFrameToBlob(f);
        await ffmpeg.writeFile(`frame_${String(f).padStart(4, '0')}.jpg`, new Uint8Array(await blob.arrayBuffer()));
      }
      const outName = `export_${item.id.replace(/[^a-zA-Z0-9]/g, '')}.${item.format}`;
      await ffmpeg.exec(['-framerate', String(fps), '-i', 'frame_%04d.jpg', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', outName]);
      const data = await ffmpeg.readFile(outName);
      const videoBlob = new Blob([data.buffer], { type: 'video/mp4' });
      updatePatch({ status: 'done', statusText: `Converted to ${item.format.toUpperCase()}`, progress: 100, downloadUrl: URL.createObjectURL(videoBlob) });
    } catch (err) {
      updatePatch({ status: 'error', statusText: 'Failed', progress: 0, error: err.message });
    }
  };

  const handleConvertAll = async () => {
    setIsBatchProcessing(true);
    for (const item of queue.filter((i) => i.status === 'ready')) await convertSingleItem(item);
    setIsBatchProcessing(false);
  };

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#ffffff', color: '#0f172a', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
      {/* Top Navbar */}
      <header style={{ position: 'sticky', top: 0, zIndex: 40, backgroundColor: 'rgba(255,255,255,0.95)', backdropFilter: 'blur(8px)', borderBottom: '1px solid #f1f5f9', padding: '14px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
        <div onClick={() => setActiveTab('converter')} style={{ fontSize: '21px', fontWeight: '800', color: '#0f172a', cursor: 'pointer' }}>
          Cardio<span style={{ color: '#0284c7' }}>DICOM</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            onClick={() => setActiveTab('converter')}
            style={{ padding: '8px 14px', borderRadius: '8px', border: activeTab === 'converter' ? 'none' : '1px solid #e2e8f0', backgroundColor: activeTab === 'converter' ? '#0284c7' : '#f8fafc', color: activeTab === 'converter' ? '#ffffff' : '#334155', fontWeight: '700', fontSize: '13px', cursor: 'pointer' }}
          >
            DICOM Files Converter
          </button>
          <button
            onClick={() => setActiveTab('echo-ai')}
            style={{ padding: '8px 14px', borderRadius: '8px', border: activeTab === 'echo-ai' ? 'none' : '1px solid #e2e8f0', backgroundColor: activeTab === 'echo-ai' ? '#0284c7' : '#f8fafc', color: activeTab === 'echo-ai' ? '#ffffff' : '#334155', fontWeight: '700', fontSize: '13px', cursor: 'pointer' }}
          >
            Echo AI
          </button>
        </div>
      </header>

      {/* TAB 1: DICOM FILES CONVERTER */}
      {activeTab === 'converter' && (
        <>
          <section style={{ maxWidth: '1140px', margin: '0 auto', padding: '44px 24px 36px 24px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(330px, 1fr))', gap: '40px', alignItems: 'center' }}>
            <div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', backgroundColor: '#f0f9ff', border: '1px solid #bae6fd', color: '#0369a1', padding: '6px 14px', borderRadius: '999px', fontSize: '13px', fontWeight: '600', marginBottom: '22px' }}>
                ● New · Batch Echo Cine Loop &amp; Still Export
              </div>
              <h1 style={{ fontSize: '42px', lineHeight: '1.13', fontWeight: '800', color: '#0f172a', margin: '0 0 18px 0' }}>
                Convert cardiac DICOM files in <span style={{ color: '#0284c7' }}>one place</span>
              </h1>
              <p style={{ fontSize: '17px', lineHeight: '1.6', color: '#475569', margin: '0 0 28px 0' }}>
                Upload single or multiple echocardiography cine loops and still scans at once. CardioDICOM converts videos into MP4, AVI, or MPEG and images into high-resolution JPEG — locally in your browser.
              </p>
              <button onClick={() => converterSectionRef.current?.scrollIntoView({ behavior: 'smooth' })} style={{ padding: '14px 28px', borderRadius: '10px', border: 'none', backgroundColor: '#0284c7', color: '#ffffff', fontWeight: '700', fontSize: '16px', cursor: 'pointer' }}>
                Start converting free →
              </button>
            </div>
            <div style={{ position: 'relative', borderRadius: '16px', overflow: 'hidden', backgroundColor: '#070e1a' }}>
              <div style={{ position: 'absolute', top: '16px', left: '20px', fontSize: '12px', fontWeight: '800', color: '#ffffff' }}>CARDIOVISUAL ENGINE</div>
              <img src="/cardio-engine.png" alt="Cardiovisual Engine" style={{ width: '100%', display: 'block' }} />
            </div>
          </section>

          <section ref={converterSectionRef} style={{ maxWidth: '760px', margin: '0 auto', padding: '12px 20px 64px 20px' }}>
            <div style={{ backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '18px', padding: '24px' }}>
              <h2 style={{ fontSize: '19px', fontWeight: '800', margin: '0 0 12px 0' }}>Cardio DICOM Batch Converter</h2>
              <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', border: '2px dashed #94a3b8', borderRadius: '14px', padding: '28px 16px', backgroundColor: '#ffffff', cursor: 'pointer' }}>
                <span style={{ fontSize: '28px' }}>📂</span>
                <span style={{ fontSize: '15px', fontWeight: '700', marginTop: '6px' }}>Tap to Upload Single or Multiple DICOM Files</span>
                <input type="file" multiple onChange={handleFilesUpload} style={{ display: 'none' }} />
              </label>

              {queue.map((item) => (
                <div key={item.id} style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '12px', marginTop: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: '700', fontSize: '14px' }}>{item.name}</div>
                    <div style={{ fontSize: '12px', color: '#64748b' }}>{item.dimensions} • {item.frameCount} frames • {item.statusText}</div>
                  </div>
                  {item.downloadUrl && (
                    <a href={item.downloadUrl} download={`${item.name.replace(/\.[^/.]+$/, '')}.${item.format}`} style={{ padding: '6px 12px', borderRadius: '8px', backgroundColor: '#059669', color: '#ffffff', fontWeight: '700', fontSize: '12px', textDecoration: 'none' }}>
                      Download
                    </a>
                  )}
                </div>
              ))}

              {queue.some((i) => i.status === 'ready') && (
                <button onClick={handleConvertAll} disabled={isBatchProcessing} style={{ width: '100%', marginTop: '14px', padding: '13px', borderRadius: '10px', border: 'none', backgroundColor: '#0284c7', color: '#ffffff', fontWeight: '700', cursor: 'pointer' }}>
                  {isBatchProcessing ? 'Converting...' : 'Convert All Files'}
                </button>
              )}
            </div>
          </section>
        </>
      )}

      {/* TAB 2: ECHO AI (COOLIFY / LOCAL CALIBRATED PANECHO + SECTOR-LOCKED SEGMENTATION) */}
      {activeTab === 'echo-ai' && (
        <main style={{ maxWidth: '900px', margin: '0 auto', padding: '28px 20px 64px 20px' }}>
          {/* AI Backend Endpoint Connection Bar */}
          <div style={{ backgroundColor: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: '12px', padding: '12px 16px', marginBottom: '20px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
            <div style={{ fontSize: '12.5px', color: '#0369a1' }}>
              <strong>PhD AI Engine (Calibrated PanEcho + Sector-Locked Segmentation):</strong> Top PHI header masked prior to inference.
            </div>
            <input
              type="text"
              value={localApiUrl}
              onChange={(e) => setLocalApiUrl(e.target.value)}
              style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #7dd3fc', fontSize: '12px', fontFamily: 'monospace', width: '290px' }}
            />
          </div>

          {/* Block 1: Multi-View 2D B-Mode Cine Loop Slots */}
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '22px', marginBottom: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h1 style={{ fontSize: '19px', fontWeight: '800', margin: 0 }}>1. Multi-View 2D B-Mode Cine Loops (Doppler-Free)</h1>
                <p style={{ fontSize: '12.5px', color: '#64748b', margin: '3px 0 0 0' }}>
                  Assign anonymized .dcm cine loops or frames to each standard acoustic window
                </p>
              </div>
              <input
                type="text"
                value={studyId}
                onChange={(e) => setStudyId(e.target.value)}
                style={{ padding: '7px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontWeight: '700', width: '120px' }}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
              {VIEW_SLOTS.map((slot) => {
                const selected = viewFiles[slot.key];
                return (
                  <label
                    key={slot.key}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      border: selected ? '2px solid #0284c7' : '1.5px dashed #cbd5e1',
                      backgroundColor: selected ? '#f0f9ff' : '#f8fafc',
                      borderRadius: '12px',
                      padding: '14px',
                      cursor: 'pointer',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: '800', color: '#0f172a' }}>{slot.label}</div>
                      <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>{slot.desc}</div>
                    </div>
                    <div style={{ marginTop: '10px', fontSize: '12px', fontWeight: '700', color: selected ? '#0369a1' : '#0284c7' }}>
                      {selected ? `✓ ${selected.name}` : '+ Select .dcm file'}
                    </div>
                    <input
                      type="file"
                      onChange={(e) => handleViewFileSelect(slot.key, e.target.files?.[0])}
                      style={{ display: 'none' }}
                    />
                  </label>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleRunLocalEchoAI}
              disabled={isAnalyzingAI}
              style={{
                width: '100%',
                marginTop: '16px',
                padding: '14px',
                borderRadius: '10px',
                border: 'none',
                backgroundColor: isAnalyzingAI ? '#94a3b8' : '#0284c7',
                color: '#ffffff',
                fontWeight: '700',
                fontSize: '15px',
                cursor: isAnalyzingAI ? 'not-allowed' : 'pointer',
              }}
            >
              {isAnalyzingAI ? 'Running Multi-View PanEcho + Segmentation Pipeline...' : 'Analyze Multi-View Study on Echo AI Engine'}
            </button>

            {aiStatus && <p style={{ fontSize: '12.5px', color: '#0284c7', fontWeight: '600', margin: '10px 0 0 0' }}>{aiStatus}</p>}
            {aiError && <p style={{ fontSize: '12.5px', color: '#dc2626', fontWeight: '600', margin: '10px 0 0 0' }}>{aiError}</p>}
          </div>

          {/* Block 5A / 5B / 7 / 8: Calibrated 2D B-Mode LVDD Prediction, Justification, Grad-CAM & Biomarkers */}
          {localAiResult && (
            <div style={{ backgroundColor: '#ecfdf5', border: '2px solid #6ee7b7', borderRadius: '16px', padding: '22px', marginBottom: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: '800', color: '#065f46' }}>
                  2D B-MODE LVDD PREDICTION (CALIBRATED PANECHO + SECTOR SEGMENTATION)
                </span>
                <span style={{ backgroundColor: '#059669', color: '#ffffff', fontSize: '12px', fontWeight: '800', padding: '4px 12px', borderRadius: '999px' }}>
                  DD Prob: {localAiResult.diastolic_dysfunction_score ?? 'N/A'} | LA Dilation Prob: {localAiResult.la_dilation_score ?? 'N/A'}
                  {localAiResult.estimated_lvef !== null && localAiResult.estimated_lvef !== undefined ? ` | 2D LVEF: ${localAiResult.estimated_lvef}%` : ''}
                </span>
              </div>

              <div style={{ fontSize: '28px', fontWeight: '900', color: '#065f46', margin: '6px 0 4px 0' }}>
                {localAiResult.lvdd_grade}
              </div>

              {localAiResult.justification && (
                <p style={{ fontSize: '13px', color: '#065f46', margin: '0 0 14px 0', lineHeight: '1.5' }}>
                  {localAiResult.justification}
                </p>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
                {Object.entries(localAiResult.views || {}).map(([vName, vData]) => (
                  <div key={vName} style={{ backgroundColor: '#ffffff', borderRadius: '12px', padding: '12px', border: '1px solid #a7f3d0' }}>
                    <div style={{ fontWeight: '800', fontSize: '13px', marginBottom: '6px' }}>
                      {vName} ({vData.frames} frames) — Grad-CAM + Cavity Contour
                    </div>
                    {vData.preview_jpeg && (
                      <img src={vData.preview_jpeg} alt={vName} style={{ width: '100%', borderRadius: '8px', marginBottom: '8px' }} />
                    )}
                    <div style={{ fontSize: '12px', color: '#334155', lineHeight: '1.5', marginBottom: '8px' }}>
                      <div><strong>Early Diastolic Recoil Slope:</strong> {vData.biomarkers?.recoil_slope} px/frame</div>
                      <div><strong>Chamber Emptying Fraction:</strong> {vData.biomarkers?.emptying_fraction}%</div>
                    </div>
                    <details style={{ fontSize: '11px', color: '#475569' }}>
                      <summary style={{ cursor: 'pointer', fontWeight: '700', color: '#0284c7' }}>
                        View All {Object.keys(vData.predictions || {}).length} PanEcho Task Outputs
                      </summary>
                      <pre style={{ marginTop: '6px', padding: '8px', backgroundColor: '#f8fafc', borderRadius: '6px', overflowX: 'auto', fontSize: '10.5px' }}>
                        {JSON.stringify(vData.predictions, null, 2)}
                      </pre>
                    </details>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Reference ASE 2025 Ground-Truth Labeler & PhD Dataset Export */}
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '22px' }}>
            <h2 style={{ fontSize: '16px', fontWeight: '800', margin: '0 0 6px 0' }}>
              2. Reference ASE 2025 Ground-Truth Label ({aseResult.grade})
            </h2>
            <p style={{ fontSize: '12px', color: '#64748b', margin: '0 0 14px 0' }}>
              Optional: Record Doppler ground-truth parameters alongside the 2D B-mode AI prediction to build your PhD validation dataset.
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
              <input type="number" step="0.1" value={echoParams.ePrimeSeptal} onChange={(e) => setEchoParams({ ...echoParams, ePrimeSeptal: e.target.value })} placeholder="Septal e′ (cm/s)" style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
              <input type="number" step="0.1" value={echoParams.ePrimeLateral} onChange={(e) => setEchoParams({ ...echoParams, ePrimeLateral: e.target.value })} placeholder="Lateral e′ (cm/s)" style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
              <input type="number" step="1" value={echoParams.eVelocity} onChange={(e) => setEchoParams({ ...echoParams, eVelocity: e.target.value })} placeholder="Mitral E (cm/s)" style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
              <input type="number" step="1" value={echoParams.aVelocity} onChange={(e) => setEchoParams({ ...echoParams, aVelocity: e.target.value })} placeholder="Mitral A (cm/s)" style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
              <input type="number" step="0.1" value={echoParams.trVelocity} onChange={(e) => setEchoParams({ ...echoParams, trVelocity: e.target.value })} placeholder="TR Vmax (m/s)" style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
              <input type="number" step="0.1" value={echoParams.lavi} onChange={(e) => setEchoParams({ ...echoParams, lavi: e.target.value })} placeholder="LAVi (mL/m²)" style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '16px' }}>
              <button type="button" onClick={handleSaveToCohort} style={{ flex: 1, padding: '12px', borderRadius: '10px', border: 'none', backgroundColor: '#0284c7', color: '#ffffff', fontWeight: '700', cursor: 'pointer' }}>
                + Save {studyId} to PhD Validation Cohort
              </button>
              {cohortRecords.length > 0 && (
                <button type="button" onClick={handleExportCSV} style={{ flex: 1, padding: '12px', borderRadius: '10px', border: 'none', backgroundColor: '#059669', color: '#ffffff', fontWeight: '700', cursor: 'pointer' }}>
                  Export PhD Dataset CSV ({cohortRecords.length})
                </button>
              )}
            </div>
          </div>
        </main>
      )}
    </div>
  );
}

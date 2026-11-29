'use client';

import { useState, useRef } from 'react';
import dicomParser from 'dicom-parser';
import { classifyASE2025 } from './lib/ase2025';

export default function CardioDicomSaaS() {
  // Active Top-Right Mode Switcher: 'converter' (Default Landing) | 'echo-ai' (PhD ASE 2025 AI)
  const [activeTab, setActiveTab] = useState('converter');

  // Navigation & Auth Modal State
  const [menuOpen, setMenuOpen] = useState(false);
  const [authModal, setAuthModal] = useState(null);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authNotice, setAuthNotice] = useState('');

  // --- Batch DICOM Converter State (Full Production Engine) ---
  const [queue, setQueue] = useState([]);
  const [isBatchProcessing, setIsBatchProcessing] = useState(false);
  const [defaultVideoFormat, setDefaultVideoFormat] = useState('mp4');
  const ffmpegRef = useRef(null);
  const converterSectionRef = useRef(null);

  // --- Echo AI (PhD ASE 2025 Grader) State ---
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

  // Live ASE 2025 Deterministic Classification
  const aseResult = classifyASE2025(echoParams);

  const scrollToConverter = () => {
    setMenuOpen(false);
    setActiveTab('converter');
    setTimeout(() => {
      converterSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 50);
  };

  const handleAuthSubmit = (e) => {
    e.preventDefault();
    setAuthNotice('Sign-in UI is ready. You can currently use the batch converter freely without an account.');
  };

  // =========================================================================
  // ECHO AI: DE-IDENTIFIED KEYFRAME EXTRACTION & GEMINI VISION CALL
  // =========================================================================
  const handleParamChange = (field, value) => {
    setEchoParams((prev) => ({ ...prev, [field]: value }));
  };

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

    const targetFrame = frames > 1 ? Math.floor(frames / 2) : 0;
    const isEncapsulated = Boolean(pixelDataElement.encapsulatedPixelData);

    const drawMaskedCanvas = (sourceCanvas) => {
      const out = document.createElement('canvas');
      out.width = sourceCanvas.width;
      out.height = sourceCanvas.height;
      const ctx = out.getContext('2d');
      ctx.drawImage(sourceCanvas, 0, 0);
      // Mask top 9% PHI banner (Patient Name / MRN / DOB) before leaving browser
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
        imgData.data.set(
          [pixelData[offset + i * 3] || 0, pixelData[offset + i * 3 + 1] || 0, pixelData[offset + i * 3 + 2] || 0, 255],
          i * 4
        );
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

      setAiStatus(`Sending ${extractedFrames.length} de-identified frames to Echo AI...`);

      const response = await fetch('/api/echo-grade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ images: extractedFrames, dicomMeta: metas }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Echo AI extraction failed.');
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

      setAiStatus('Echo AI extraction complete. Review or adjust any measurement below.');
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
    a.download = `ASE2025_EchoAI_Cohort_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // =========================================================================
  // DICOM FILES CONVERTER: FULL BATCH MP4/AVI/MPEG/JPEG ENGINE
  // =========================================================================
  const handleFilesUpload = async (e) => {
    const selectedFiles = Array.from(e.target.files || []);
    if (selectedFiles.length === 0) return;

    const parsedItems = await Promise.all(
      selectedFiles.map(async (uploadedFile, idx) => {
        const id = `${Date.now()}-${idx}-${uploadedFile.name}`;
        try {
          const arrayBuffer = await uploadedFile.arrayBuffer();
          const byteArray = new Uint8Array(arrayBuffer);
          const dataSet = dicomParser.parseDicom(byteArray);

          const frames = dataSet.intString('x00280008') || 1;
          const rows = dataSet.uint16('x00280010') || 0;
          const cols = dataSet.uint16('x00280011') || 0;
          const photometric = (dataSet.string('x00280004') || 'MONOCHROME2').trim();
          const pixelDataElement = dataSet.elements.x7fe00010;
          const isEncapsulated = Boolean(pixelDataElement?.encapsulatedPixelData);
          const isVideo = frames > 1;

          return {
            id,
            file: uploadedFile,
            name: uploadedFile.name,
            sizeMB: (uploadedFile.size / (1024 * 1024)).toFixed(2),
            isVideo,
            frameCount: frames,
            dimensions: `${cols} × ${rows} px`,
            encodingInfo: `${isEncapsulated ? 'Compressed JPEG' : 'Raw'} • ${photometric}`,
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
            encodingInfo: 'Invalid DICOM',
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

  const updateItemFormat = (id, newFormat) => {
    setQueue((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              format: newFormat,
              status: item.status === 'done' ? 'ready' : item.status,
              statusText: item.status === 'done' ? 'Format changed — ready' : item.statusText,
              downloadUrl: '',
            }
          : item
      )
    );
  };

  const applyFormatToAllVideos = (fmt) => {
    setDefaultVideoFormat(fmt);
    setQueue((prev) =>
      prev.map((item) =>
        item.isVideo
          ? {
              ...item,
              format: fmt,
              status: item.status === 'done' ? 'ready' : item.status,
              statusText: item.status === 'done' ? 'Format changed — ready' : item.statusText,
              downloadUrl: '',
            }
          : item
      )
    );
  };

  const removeQueueItem = (id) => {
    setQueue((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target?.downloadUrl) URL.revokeObjectURL(target.downloadUrl);
      return prev.filter((i) => i.id !== id);
    });
  };

  const clearQueue = () => {
    queue.forEach((item) => {
      if (item.downloadUrl) URL.revokeObjectURL(item.downloadUrl);
    });
    setQueue([]);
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
    const updatePatch = (patch) => {
      setQueue((prev) => prev.map((q) => (q.id === item.id ? { ...q, ...patch } : q)));
    };

    updatePatch({ status: 'converting', statusText: 'Parsing pixels...', progress: 10, error: '' });

    try {
      const arrayBuffer = await item.file.arrayBuffer();
      const byteArray = new Uint8Array(arrayBuffer);
      const dataSet = dicomParser.parseDicom(byteArray);

      const rows = dataSet.uint16('x00280010');
      const cols = dataSet.uint16('x00280011');
      const samplesPerPixel = dataSet.uint16('x00280002') || 1;
      const photometric = (dataSet.string('x00280004') || 'MONOCHROME2').trim();
      const planarConfig = dataSet.uint16('x00280006') || 0;
      const bitsAllocated = dataSet.uint16('x00280100') || 8;
      const frameTime = dataSet.floatString('x00181063');
      const recommendedFps = dataSet.intString('x00082144');
      const fps = recommendedFps || (frameTime ? Math.round(1000 / frameTime) : 25);

      const pixelDataElement = dataSet.elements.x7fe00010;
      if (!pixelDataElement) {
        throw new Error('No pixel data (7FE0,0010) found.');
      }

      const isEncapsulated = Boolean(pixelDataElement.encapsulatedPixelData);

      const renderFrameToBlob = (frameIndex) => {
        return new Promise((resolve, reject) => {
          if (isEncapsulated) {
            try {
              const hasOffsetTable =
                pixelDataElement.basicOffsetTable &&
                pixelDataElement.basicOffsetTable.length > 0;

              const frameBytes = hasOffsetTable
                ? dicomParser.readEncapsulatedImageFrame(dataSet, pixelDataElement, frameIndex)
                : dicomParser.readEncapsulatedPixelDataFromFragments(
                    dataSet,
                    pixelDataElement,
                    frameIndex
                  );

              const rawBlob = new Blob([frameBytes], { type: 'image/jpeg' });
              const imgUrl = URL.createObjectURL(rawBlob);
              const img = new Image();
              img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width || cols;
                canvas.height = img.height || rows;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                URL.revokeObjectURL(imgUrl);
                canvas.toBlob((cleanBlob) => resolve(cleanBlob), 'image/jpeg', 0.95);
              };
              img.onerror = () => {
                URL.revokeObjectURL(imgUrl);
                reject(new Error('Unsupported DICOM compression codec (RLE / JPEG 2000).'));
              };
              img.src = imgUrl;
              return;
            } catch (encErr) {
              reject(new Error(`Frame ${frameIndex + 1} extraction failed: ${encErr.message}`));
              return;
            }
          }

          const bytesPerSample = bitsAllocated / 8;
          const pixelData = new Uint8Array(
            dataSet.byteArray.buffer,
            pixelDataElement.dataOffset,
            pixelDataElement.length
          );

          const canvas = document.createElement('canvas');
          canvas.width = cols;
          canvas.height = rows;
          const ctx = canvas.getContext('2d');
          const imgData = ctx.createImageData(cols, rows);
          const totalPixels = cols * rows;

          const ybrToRgb = (y, cb, cr) => {
            const r = Math.min(255, Math.max(0, Math.round(y + 1.402 * (cr - 128))));
            const g = Math.min(
              255,
              Math.max(0, Math.round(y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128)))
            );
            const b = Math.min(255, Math.max(0, Math.round(y + 1.772 * (cb - 128))));
            return [r, g, b];
          };

          if (photometric === 'YBR_FULL_422') {
            const frameByteOffset = frameIndex * totalPixels * 2;
            for (let i = 0; i < totalPixels; i += 2) {
              const idx = frameByteOffset + i * 2;
              const y0 = pixelData[idx] || 0;
              const cb = pixelData[idx + 1] || 128;
              const y1 = pixelData[idx + 2] || 0;
              const cr = pixelData[idx + 3] || 128;

              const [r0, g0, b0] = ybrToRgb(y0, cb, cr);
              const [r1, g1, b1] = ybrToRgb(y1, cb, cr);

              imgData.data[i * 4] = r0;
              imgData.data[i * 4 + 1] = g0;
              imgData.data[i * 4 + 2] = b0;
              imgData.data[i * 4 + 3] = 255;

              if (i + 1 < totalPixels) {
                imgData.data[(i + 1) * 4] = r1;
                imgData.data[(i + 1) * 4 + 1] = g1;
                imgData.data[(i + 1) * 4 + 2] = b1;
                imgData.data[(i + 1) * 4 + 3] = 255;
              }
            }
          } else if (samplesPerPixel === 3) {
            const frameByteOffset = frameIndex * totalPixels * 3 * bytesPerSample;
            const isYbr = photometric.startsWith('YBR');

            for (let i = 0; i < totalPixels; i++) {
              let c0, c1, c2;
              if (planarConfig === 0) {
                const idx = frameByteOffset + i * 3;
                c0 = pixelData[idx] || 0;
                c1 = pixelData[idx + 1] || 0;
                c2 = pixelData[idx + 2] || 0;
              } else {
                c0 = pixelData[frameByteOffset + i] || 0;
                c1 = pixelData[frameByteOffset + totalPixels + i] || 0;
                c2 = pixel

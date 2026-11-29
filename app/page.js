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
                c2 = pixelData[frameByteOffset + totalPixels * 2 + i] || 0;
              }

              const [r, g, b] = isYbr ? ybrToRgb(c0, c1, c2) : [c0, c1, c2];
              imgData.data[i * 4] = r;
              imgData.data[i * 4 + 1] = g;
              imgData.data[i * 4 + 2] = b;
              imgData.data[i * 4 + 3] = 255;
            }
          } else {
            const frameByteOffset = frameIndex * totalPixels * bytesPerSample;
            let maxVal = 255;
            if (bytesPerSample === 2) {
              maxVal = 1;
              for (let i = 0; i < totalPixels; i++) {
                const low = pixelData[frameByteOffset + i * 2] || 0;
                const high = pixelData[frameByteOffset + i * 2 + 1] || 0;
                const v = (high << 8) | low;
                if (v > maxVal) maxVal = v;
              }
            }

            const invert = photometric === 'MONOCHROME1';
            for (let i = 0; i < totalPixels; i++) {
              let val = 0;
              if (bytesPerSample === 2) {
                const low = pixelData[frameByteOffset + i * 2] || 0;
                const high = pixelData[frameByteOffset + i * 2 + 1] || 0;
                const raw16 = (high << 8) | low;
                val = Math.round((raw16 / maxVal) * 255);
              } else {
                val = pixelData[frameByteOffset + i] || 0;
              }
              if (invert) val = 255 - val;

              imgData.data[i * 4] = val;
              imgData.data[i * 4 + 1] = val;
              imgData.data[i * 4 + 2] = val;
              imgData.data[i * 4 + 3] = 255;
            }
          }

          ctx.putImageData(imgData, 0, 0);
          canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.95);
        });
      };

      if (!item.isVideo || item.format === 'jpeg') {
        updatePatch({ statusText: 'Rendering JPEG...', progress: 65 });
        const jpegBlob = await renderFrameToBlob(0);
        const url = URL.createObjectURL(jpegBlob);
        updatePatch({
          status: 'done',
          statusText: 'Converted to JPEG',
          progress: 100,
          downloadUrl: url,
        });
        return;
      }

      updatePatch({ statusText: 'Loading encoder...', progress: 15 });
      const ffmpeg = await loadFFmpeg();

      for (let f = 0; f < item.frameCount; f++) {
        updatePatch({
          statusText: `Frame ${f + 1}/${item.frameCount}`,
          progress: 20 + Math.round(((f + 1) / item.frameCount) * 55),
        });
        const blob = await renderFrameToBlob(f);
        const buf = new Uint8Array(await blob.arrayBuffer());
        await ffmpeg.writeFile(`frame_${String(f).padStart(4, '0')}.jpg`, buf);
      }

      updatePatch({ statusText: `Encoding ${item.format.toUpperCase()}...`, progress: 82 });
      const outputName = `export_${item.id.replace(/[^a-zA-Z0-9]/g, '')}.${item.format}`;

      const ffmpegArgs =
        item.format === 'mp4'
          ? [
              '-framerate',
              String(fps),
              '-i',
              'frame_%04d.jpg',
              '-vf',
              'scale=trunc(iw/2)*2:trunc(ih/2)*2',
              '-c:v',
              'libx264',
              '-pix_fmt',
              'yuv420p',
              outputName,
            ]
          : [
              '-framerate',
              String(fps),
              '-i',
              'frame_%04d.jpg',
              '-vf',
              'scale=trunc(iw/2)*2:trunc(ih/2)*2',
              outputName,
            ];

      await ffmpeg.exec(ffmpegArgs);

      const data = await ffmpeg.readFile(outputName);
      const mimeMap = { mp4: 'video/mp4', avi: 'video/x-msvideo', mpeg: 'video/mpeg' };
      const videoBlob = new Blob([data.buffer], {
        type: mimeMap[item.format] || 'video/mp4',
      });

      for (let f = 0; f < item.frameCount; f++) {
        try {
          await ffmpeg.deleteFile(`frame_${String(f).padStart(4, '0')}.jpg`);
        } catch (_) {}
      }
      try {
        await ffmpeg.deleteFile(outputName);
      } catch (_) {}

      const url = URL.createObjectURL(videoBlob);
      updatePatch({
        status: 'done',
        statusText: `Converted to ${item.format.toUpperCase()} (${fps} FPS)`,
        progress: 100,
        downloadUrl: url,
      });
    } catch (err) {
      updatePatch({
        status: 'error',
        statusText: 'Conversion failed',
        progress: 0,
        error: err.message || 'Unknown error',
      });
    }
  };

  const handleConvertAll = async () => {
    if (isBatchProcessing) return;
    const pending = queue.filter((item) => item.status === 'ready');
    if (pending.length === 0) return;

    setIsBatchProcessing(true);
    for (const item of pending) {
      await convertSingleItem(item);
    }
    setIsBatchProcessing(false);
  };

  const handleDownloadAll = () => {
    const completed = queue.filter((item) => item.status === 'done' && item.downloadUrl);
    completed.forEach((item, index) => {
      setTimeout(() => {
        const cleanBase = item.name.replace(/\.[^/.]+$/, '');
        const a = document.createElement('a');
        a.href = item.downloadUrl;
        a.download = `${cleanBase}.${item.format}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }, index * 350);
    });
  };

  const readyCount = queue.filter((i) => i.status === 'ready').length;
  const doneCount = queue.filter((i) => i.status === 'done').length;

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
    <div style={{ minHeight: '100vh', backgroundColor: '#ffffff', color: '#0f172a', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
      
      {/* Top Navbar with Right-Side Switcher */}
      <header style={{ position: 'sticky', top: 0, zIndex: 40, backgroundColor: 'rgba(255,255,255,0.95)', backdropFilter: 'blur(8px)', borderBottom: '1px solid #f1f5f9', padding: '14px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
        <div
          onClick={() => setActiveTab('converter')}
          style={{ fontSize: '21px', fontWeight: '800', letterSpacing: '-0.02em', color: '#0f172a', cursor: 'pointer' }}
        >
          Cardio<span style={{ color: '#0284c7' }}>DICOM</span>
        </div>

        {/* Right Side: DICOM Files Converter | Echo AI | Menu */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            onClick={() => setActiveTab('converter')}
            style={{
              padding: '8px 14px',
              borderRadius: '8px',
              border: activeTab === 'converter' ? 'none' : '1px solid #e2e8f0',
              backgroundColor: activeTab === 'converter' ? '#0284c7' : '#f8fafc',
              color: activeTab === 'converter' ? '#ffffff' : '#334155',
              fontWeight: '700',
              fontSize: '13px',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            DICOM Files Converter
          </button>

          <button
            onClick={() => setActiveTab('echo-ai')}
            style={{
              padding: '8px 14px',
              borderRadius: '8px',
              border: activeTab === 'echo-ai' ? 'none' : '1px solid #e2e8f0',
              backgroundColor: activeTab === 'echo-ai' ? '#0284c7' : '#f8fafc',
              color: activeTab === 'echo-ai' ? '#ffffff' : '#334155',
              fontWeight: '700',
              fontSize: '13px',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            Echo AI
          </button>

          <button
            onClick={() => setMenuOpen(true)}
            aria-label="Open menu"
            style={{ background: 'none', border: 'none', fontSize: '22px', color: '#334155', cursor: 'pointer', padding: '4px 6px', marginLeft: '2px' }}
          >
            ☰
          </button>
        </div>
      </header>

      {/* Slide-out Navigation Drawer */}
      {menuOpen && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 50, display: 'flex', justifyContent: 'flex-end', backgroundColor: 'rgba(15, 23, 42, 0.45)', backdropFilter: 'blur(3px)' }} onClick={() => setMenuOpen(false)}>
          <div style={{ width: '78%', maxWidth: '320px', backgroundColor: '#ffffff', height: '100%', padding: '24px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', boxShadow: '-10px 0 30px rgba(0,0,0,0.15)' }} onClick={(e) => e.stopPropagation()}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
                <span style={{ fontSize: '20px', fontWeight: '800', color: '#0f172a' }}>
                  Cardio<span style={{ color: '#0284c7' }}>DICOM</span>
                </span>
                <button onClick={() => setMenuOpen(false)} style={{ background: 'none', border: 'none', fontSize: '22px', color: '#64748b', cursor: 'pointer' }}>✕</button>
              </div>

              <nav style={{ display: 'flex', flexDirection: 'column', gap: '20px', fontSize: '16px', fontWeight: '600', color: '#475569' }}>
                <a href="#converter" onClick={scrollToConverter} style={{ textDecoration: 'none', color: activeTab === 'converter' ? '#0284c7' : 'inherit' }}>
                  DICOM Files Converter
                </a>
                <a href="#echo-ai" onClick={(e) => { e.preventDefault(); setMenuOpen(false); setActiveTab('echo-ai'); }} style={{ textDecoration: 'none', color: activeTab === 'echo-ai' ? '#0284c7' : 'inherit' }}>
                  Echo AI (ASE 2025 Research)
                </a>
                <a href="#how-it-works" onClick={() => { setMenuOpen(false); setActiveTab('converter'); }} style={{ textDecoration: 'none', color: 'inherit' }}>
                  How it works
                </a>
                <a href="#security" onClick={() => setMenuOpen(false)} style={{ textDecoration: 'none', color: 'inherit' }}>
                  HIPAA &amp; Privacy
                </a>
              </nav>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <button
                onClick={() => { setMenuOpen(false); setAuthNotice(''); setAuthModal('signin'); }}
                style={{ width: '100%', padding: '12px', borderRadius: '10px', border: '1px solid #cbd5e1', backgroundColor: '#ffffff', color: '#0f172a', fontWeight: '600', fontSize: '15px', cursor: 'pointer' }}
              >
                Sign in
              </button>
              <button
                onClick={() => { setMenuOpen(false); setAuthNotice(''); setAuthModal('signup'); }}
                style={{ width: '100%', padding: '12px', borderRadius: '10px', border: 'none', backgroundColor: '#0284c7', color: '#ffffff', fontWeight: '600', fontSize: '15px', cursor: 'pointer' }}
              >
                Start free →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          VIEW 1: DICOM FILES CONVERTER (DEFAULT PRODUCTION LANDING + CONVERTER)
         ===================================================================== */}
      {activeTab === 'converter' && (
        <>
          {/* 2-Column Hero Section with Cardiovisual Engine Banner */}
          <section style={{ maxWidth: '1140px', margin: '0 auto', padding: '44px 24px 36px 24px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(330px, 1fr))', gap: '40px', alignItems: 'center' }}>
            <div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', backgroundColor: '#f0f9ff', border: '1px solid #bae6fd', color: '#0369a1', padding: '6px 14px', borderRadius: '999px', fontSize: '13px', fontWeight: '600', marginBottom: '22px' }}>
                <span style={{ width: '7px', height: '7px', borderRadius: '50%', backgroundColor: '#0284c7' }} />
                New · Batch Echo Cine Loop &amp; Still Export
              </div>

              <h1 style={{ fontSize: '42px', lineHeight: '1.13', fontWeight: '800', letterSpacing: '-0.03em', color: '#0f172a', margin: '0 0 18px 0' }}>
                Convert cardiac DICOM files in <span style={{ color: '#0284c7' }}>one place</span>
              </h1>

              <p style={{ fontSize: '17px', lineHeight: '1.6', color: '#475569', margin: '0 0 28px 0' }}>
                Upload single or multiple echocardiography cine loops and still scans at once. CardioDICOM converts videos into MP4, AVI, or MPEG and images into high-resolution JPEG — 100% locally in your browser.
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxWidth: '340px' }}>
                <button
                  onClick={scrollToConverter}
                  style={{ width: '100%', padding: '14px 20px', borderRadius: '10px', border: 'none', backgroundColor: '#0284c7', color: '#ffffff', fontWeight: '700', fontSize: '16px', cursor: 'pointer', boxShadow: '0 4px 14px rgba(2, 132, 199, 0.25)' }}
                >
                  Start converting free →
                </button>
                <button
                  onClick={() => { setAuthNotice(''); setAuthModal('signin'); }}
                  style={{ width: '100%', padding: '13px 20px', borderRadius: '10px', border: '1px solid #cbd5e1', backgroundColor: '#ffffff', color: '#0f172a', fontWeight: '600', fontSize: '15px', cursor: 'pointer' }}
                >
                  Sign in to workspace
                </button>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', marginTop: '22px', fontSize: '13px', color: '#64748b', fontWeight: '500' }}>
                <span><strong style={{ color: '#10b981' }}>✓</strong> Batch multi-file upload</span>
                <span><strong style={{ color: '#10b981' }}>✓</strong> 100% browser-based</span>
                <span><strong style={{ color: '#10b981' }}>✓</strong> Zero server uploads</span>
              </div>
            </div>

            <div>
              <div style={{ position: 'relative', borderRadius: '16px', overflow: 'hidden', boxShadow: '0 20px 35px -10px rgba(15, 23, 42, 0.35)', border: '1px solid #1e293b', backgroundColor: '#070e1a' }}>
                <div style={{ position: 'absolute', top: '16px', left: '20px', zIndex: 2, fontSize: '12px', fontWeight: '800', letterSpacing: '0.08em', color: '#ffffff', textShadow: '0 2px 6px rgba(0,0,0,0.85)' }}>
                  CARDIOVISUAL ENGINE
                </div>
                <img
                  src="/cardio-engine.png"
                  alt="Cardiovisual 3D Engine"
                  style={{ width: '100%', height: 'auto', display: 'block' }}
                />
              </div>
            </div>
          </section>

          {/* Interactive Batch Converter Section */}
          <section ref={converterSectionRef} id="converter" style={{ maxWidth: '760px', margin: '0 auto', padding: '12px 20px 64px 20px' }}>
            <div style={{ backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '18px', padding: '24px', boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.06)' }}>
              
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
                <div>
                  <h2 style={{ fontSize: '19px', fontWeight: '800', margin: 0, color: '#0f172a' }}>
                    Cardio DICOM Batch Converter
                  </h2>
                  <p style={{ fontSize: '12px', color: '#64748b', margin: '2px 0 0 0' }}>
                    Select 1 or multiple DICOM files — each converts to its own format
                  </p>
                </div>
                <span style={{ fontSize: '11px', fontWeight: '700', backgroundColor: '#e0f2fe', color: '#0369a1', padding: '4px 10px', borderRadius: '999px' }}>
                  LOCAL BATCH ENGINE
                </span>
              </div>

              <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', border: '2px dashed #94a3b8', borderRadius: '14px', padding: '28px 16px', backgroundColor: '#ffffff', cursor: 'pointer', textAlign: 'center' }}>
                <span style={{ fontSize: '30px', marginBottom: '8px' }}>📂</span>
                <span style={{ fontSize: '15px', fontWeight: '700', color: '#0f172a' }}>
                  {queue.length > 0 ? 'Tap to Add More DICOM Files' : 'Tap to Upload Single or Multiple DICOM Files'}
                </span>
                <span style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>
                  Hold Ctrl / Cmd or drag-select multiple files • Videos → MP4, AVI, MPEG | Images → JPEG
                </span>
                <input
                  type="file"
                  multiple
                  onChange={handleFilesUpload}
                  style={{ display: 'none' }}
                />
              </label>

              {queue.length > 0 && (
                <div style={{ marginTop: '18px', padding: '12px 14px', backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                  <div style={{ fontSize: '13px', fontWeight: '700', color: '#0f172a' }}>
                    {queue.length} {queue.length === 1 ? 'File' : 'Files'} Queued ({doneCount} converted)
                  </div>

                  {queue.some((i) => i.isVideo) && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
                      <span style={{ color: '#64748b', fontWeight: '600' }}>All Videos:</span>
                      {['mp4', 'avi', 'mpeg'].map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => applyFormatToAllVideos(fmt)}
                          style={{
                            padding: '4px 9px',
                            borderRadius: '6px',
                            border: defaultVideoFormat === fmt ? '1.5px solid #0284c7' : '1px solid #cbd5e1',
                            backgroundColor: defaultVideoFormat === fmt ? '#e0f2fe' : '#f8fafc',
                            color: defaultVideoFormat === fmt ? '#0369a1' : '#475569',
                            fontWeight: '700',
                            fontSize: '11px',
                            cursor: 'pointer',
                            textTransform: 'uppercase',
                          }}
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={clearQueue}
                    disabled={isBatchProcessing}
                    style={{ background: 'none', border: 'none', color: '#dc2626', fontSize: '12px', fontWeight: '600', cursor: isBatchProcessing ? 'not-allowed' : 'pointer' }}
                  >
                    Clear all
                  </button>
                </div>
              )}

              {queue.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '14px' }}>
                  {queue.map((item) => {
                    const cleanBase = item.name.replace(/\.[^/.]+$/, '');
                    return (
                      <div
                        key={item.id}
                        style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px 16px' }}
                      >
                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                          <div style={{ minWidth: '180px', flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <span style={{ fontSize: '16px' }}>{item.isVideo ? '🎬' : '🖼️'}</span>
                              <span style={{ fontSize: '14px', fontWeight: '700', color: '#0f172a', wordBreak: 'break-all' }}>
                                {item.name}
                              </span>
                            </div>
                            <div style={{ fontSize: '12px', color: '#64748b', marginTop: '3px' }}>
                              {item.sizeMB} MB • {item.dimensions} •{' '}
                              <strong style={{ color: item.isVideo ? '#0284c7' : '#059669' }}>
                                {item.isVideo ? `Video (${item.frameCount} frames)` : 'Still Image (1 frame)'}
                              </strong>
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            {item.status !== 'error' && (
                              <select
                                value={item.format}
                                disabled={isBatchProcessing}
                                onChange={(e) => updateItemFormat(item.id, e.target.value)}
                                style={{
                                  padding: '6px 10px',
                                  borderRadius: '8px',
                                  border: '1px solid #cbd5e1',
                                  backgroundColor: '#f8fafc',
                                  color: '#0f172a',
                                  fontWeight: '700',
                                  fontSize: '12px',
                                  textTransform: 'uppercase',
                                  cursor: 'pointer',
                                }}
                              >
                                {item.isVideo ? (
                                  <>
                                    <option value="mp4">MP4</option>
                                    <option value="avi">AVI</option>
                                    <option value="mpeg">MPEG</option>
                                  </>
                                ) : (
                                  <option value="jpeg">JPEG</option>
                                )}
                              </select>
                            )}

                            {item.status === 'done' && item.downloadUrl && (
                              <a
                                href={item.downloadUrl}
                                download={`${cleanBase}.${item.format}`}
                                style={{
                                  padding: '7px 14px',
                                  borderRadius: '8px',
                                  backgroundColor: '#059669',
                                  color: '#ffffff',
                                  fontWeight: '700',
                                  fontSize: '12px',
                                  textDecoration: 'none',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                Download .{item.format.toUpperCase()}
                              </a>
                            )}

                            <button
                              type="button"
                              onClick={() => removeQueueItem(item.id)}
                              disabled={isBatchProcessing && item.status === 'converting'}
                              title="Remove file"
                              style={{ background: 'none', border: 'none', color: '#94a3b8', fontSize: '16px', cursor: 'pointer', padding: '4px' }}
                            >
                              ✕
                            </button>
                          </div>
                        </div>

                        <div style={{ marginTop: '10px' }}>
                          {item.status === 'converting' && (
                            <div style={{ width: '100%', height: '5px', backgroundColor: '#e2e8f0', borderRadius: '999px', overflow: 'hidden', marginBottom: '6px' }}>
                              <div style={{ width: `${item.progress}%`, height: '100%', backgroundColor: '#0284c7', transition: 'width 0.25s ease' }} />
                            </div>
                          )}
                          <div style={{ fontSize: '12px', color: item.status === 'error' ? '#dc2626' : item.status === 'done' ? '#059669' : '#64748b', fontWeight: '500' }}>
                            {item.error ? `Error: ${item.error}` : item.statusText}
                          </div>
                        </div>

                        {item.status === 'done' && item.downloadUrl && (
                          <div style={{ marginTop: '10px' }}>
                            {item.isVideo && item.format === 'mp4' ? (
                              <video
                                src={item.downloadUrl}
                                controls
                                loop
                                muted
                                playsInline
                                style={{ width: '100%', maxHeight: '240px', borderRadius: '8px', backgroundColor: '#000000' }}
                              />
                            ) : !item.isVideo ? (
                              <img
                                src={item.downloadUrl}
                                alt={item.name}
                                style={{ maxWidth: '100%', maxHeight: '220px', borderRadius: '8px', border: '1px solid #e2e8f0' }}
                              />
                            ) : null}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {queue.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '18px' }}>
                  {readyCount > 0 && (
                    <button
                      type="button"
                      onClick={handleConvertAll}
                      disabled={isBatchProcessing}
                      style={{
                        flex: 1,
                        minWidth: '200px',
                        padding: '14px',
                        borderRadius: '10px',
                        border: 'none',
                        backgroundColor: isBatchProcessing ? '#94a3b8' : '#0284c7',
                        color: '#ffffff',
                        fontWeight: '700',
                        fontSize: '15px',
                        cursor: isBatchProcessing ? 'not-allowed' : 'pointer',
                      }}
                    >
                      {isBatchProcessing
                        ? 'Converting Batch...'
                        : `Convert ${readyCount} ${readyCount === 1 ? 'File' : 'Files'}`}
                    </button>
                  )}

                  {doneCount > 1 && (
                    <button
                      type="button"
                      onClick={handleDownloadAll}
                      style={{
                        flex: 1,
                        minWidth: '200px',
                        padding: '14px',
                        borderRadius: '10px',
                        border: 'none',
                        backgroundColor: '#059669',
                        color: '#ffffff',
                        fontWeight: '700',
                        fontSize: '15px',
                        cursor: 'pointer',
                      }}
                    >
                      Download All ({doneCount} Files)
                    </button>
                  )}
                </div>
              )}

            </div>
          </section>

          {/* How It Works Section */}
          <section id="how-it-works" style={{ backgroundColor: '#f8fafc', borderTop: '1px solid #f1f5f9', padding: '48px 20px' }}>
            <div style={{ maxWidth: '760px', margin: '0 auto' }}>
              <h2 style={{ fontSize: '24px', fontWeight: '800', margin: '0 0 24px 0', color: '#0f172a' }}>How it works</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
                <div style={{ backgroundColor: '#ffffff', padding: '20px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontWeight: '800', color: '#0284c7', marginBottom: '6px' }}>1. Batch Upload</div>
                  <p style={{ fontSize: '14px', color: '#475569', margin: 0 }}>Select 1 or 10+ DICOM videos and still images together in one step.</p>
                </div>
                <div style={{ backgroundColor: '#ffffff', padding: '20px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontWeight: '800', color: '#0284c7', marginBottom: '6px' }}>2. Auto Format Mapping</div>
                  <p style={{ fontSize: '14px', color: '#475569', margin: 0 }}>Cine loops map to MP4/AVI/MPEG and still frames map to JPEG automatically.</p>
                </div>
                <div style={{ backgroundColor: '#ffffff', padding: '20px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontWeight: '800', color: '#0284c7', marginBottom: '6px' }}>3. Individual or All Export</div>
                  <p style={{ fontSize: '14px', color: '#475569', margin: 0 }}>Preview each file inline and download individually or all at once.</p>
                </div>
              </div>
            </div>
          </section>
        </>
      )}

      {/* =====================================================================
          VIEW 2: ECHO AI (PHD RESEARCH · ASE 2025 GRADER & COHORT EXPORT)
         ===================================================================== */}
      {activeTab === 'echo-ai' && (
        <main style={{ maxWidth: '820px', margin: '0 auto', padding: '28px 20px 64px 20px' }}>
          <div style={{ backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '12px', padding: '12px 16px', fontSize: '12.5px', color: '#1e40af', marginBottom: '20px' }}>
            <strong>Echo AI · ASE 2025 Research Module:</strong> Top patient header bar is masked in-browser prior to AI extraction. For research &amp; educational validation only.
          </div>

          {/* Step 1: Upload Patient DICOM Study for Echo AI Extraction */}
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '22px', marginBottom: '20px', boxShadow: '0 4px 12px rgba(15,23,42,0.04)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', gap: '10px', flexWrap: 'wrap' }}>
              <div>
                <h1 style={{ fontSize: '19px', fontWeight: '800', margin: 0 }}>1. Upload Patient Echo DICOM Files</h1>
                <p style={{ fontSize: '12.5px', color: '#64748b', margin: '3px 0 0 0' }}>
                  Select 2D views + Doppler loops (MV Inflow, TDI e′, TR jet) for automated Echo AI caliper extraction
                </p>
              </div>
              <input
                type="text"
                value={studyId}
                onChange={(e) => setStudyId(e.target.value)}
                placeholder="Case ID"
                style={{ padding: '7px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontWeight: '700', width: '115px' }}
              />
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', border: '2px dashed #0284c7', borderRadius: '12px', padding: '24px 16px', backgroundColor: '#f0f9ff', cursor: 'pointer', textAlign: 'center' }}>
              <span style={{ fontSize: '28px', marginBottom: '6px' }}>🫀</span>
              <span style={{ fontSize: '14.5px', fontWeight: '700', color: '#0369a1' }}>
                {isAnalyzingAI ? 'Analyzing Echo Loops with Echo AI...' : 'Select Patient DICOM Videos / Images'}
              </span>
              <span style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>
                {studyFiles.length > 0 ? `${studyFiles.length} DICOM files loaded` : 'Supports multi-frame cine loops & still Doppler captures'}
              </span>
              <input type="file" multiple onChange={handleRunAIAnalysis} disabled={isAnalyzingAI} style={{ display: 'none' }} />
            </label>

            {aiStatus && <p style={{ fontSize: '12.5px', color: '#0284c7', fontWeight: '600', margin: '10px 0 0 0' }}>{aiStatus}</p>}
            {aiError && <p style={{ fontSize: '12.5px', color: '#dc2626', fontWeight: '600', margin: '10px 0 0 0' }}>{aiError}</p>}

            {(detectedViews.length > 0 || visualFindings.length > 0) && (
              <div style={{ marginTop: '14px', padding: '12px', backgroundColor: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0', fontSize: '12.5px' }}>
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
          <div style={{ backgroundColor: badgeStyle.bg, border: `2px solid ${badgeStyle.border}`, borderRadius: '16px', padding: '22px', marginBottom: '20px' }}>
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
            <p style={{ fontSize: '13.5px', color: badgeStyle.text, margin: '0 0 12px 0', lineHeight: '1.5' }}>
              {aseResult.reasoning}
            </p>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', fontSize: '12.5px', fontWeight: '700', color: badgeStyle.text }}>
              <span>Avg e′: {aseResult.avgEPrime} cm/s</span>
              <span>•</span>
              <span>Avg E/e′: {aseResult.avgEEPrime}</span>
              <span>•</span>
              <span>E/A Ratio: {aseResult.eaRatio}</span>
            </div>

            {aseResult.criticalFlags.length > 0 && (
              <div style={{ marginTop: '12px', padding: '10px', backgroundColor: '#fee2e2', borderRadius: '8px', color: '#991b1b', fontSize: '12.5px', fontWeight: '700' }}>
                ⚠️ Critical Flags: {aseResult.criticalFlags.join(' | ')}
              </div>
            )}

            {aseResult.caveats.length > 0 && (
              <div style={{ marginTop: '8px', fontSize: '12px', color: '#92400e', fontWeight: '600' }}>
                Note: {aseResult.caveats.join(' ')}
              </div>
            )}
          </div>

          {/* Step 3: Verify / Adjust Extracted Doppler Parameters */}
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '22px', marginBottom: '20px' }}>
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

      {/* Dark SaaS Footer */}
      <footer id="security" style={{ backgroundColor: '#090d16', color: '#94a3b8', padding: '48px 24px 36px 24px' }}>
        <div style={{ maxWidth: '760px', margin: '0 auto' }}>
          <div style={{ fontSize: '22px', fontWeight: '800', color: '#38bdf8', marginBottom: '12px' }}>
            Cardio<span style={{ color: '#ffffff' }}>DICOM</span>
          </div>
          <p style={{ fontSize: '14px', lineHeight: '1.6', maxWidth: '460px', margin: '0 0 32px 0' }}>
            The browser-native platform that helps clinicians, researchers, and imaging labs convert cardiac DICOM files and evaluate ASE 2025 echo parameters safely — all in one place.
          </p>
          <div style={{ borderTop: '1px solid #1e293b', paddingTop: '24px', textAlign: 'center', fontSize: '13px', color: '#64748b' }}>
            © 2026 CardioDICOM. All rights reserved.
          </div>
        </div>
      </footer>

      {/* Sign In / Sign Up Modal */}
      {authModal && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 60, backgroundColor: 'rgba(15, 23, 42, 0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }} onClick={() => setAuthModal(null)}>
          <div style={{ width: '100%', maxWidth: '380px', backgroundColor: '#ffffff', borderRadius: '16px', padding: '24px', boxShadow: '0 20px 40px rgba(0,0,0,0.25)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ fontSize: '19px', fontWeight: '800', margin: 0, color: '#0f172a' }}>
                {authModal === 'signin' ? 'Sign in to CardioDICOM' : 'Create free account'}
              </h3>
              <button onClick={() => setAuthModal(null)} style={{ background: 'none', border: 'none', fontSize: '20px', color: '#64748b', cursor: 'pointer' }}>✕</button>
            </div>

            <form onSubmit={handleAuthSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#334155', marginBottom: '4px' }}>Email address</label>
                <input
                  type="email"
                  required
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder="doctor@hospital.org"
                  style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px', boxSizing: 'border-box' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#334155', marginBottom: '4px' }}>Password</label>
                <input
                  type="password"
                  required
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder="••••••••"
                  style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px', boxSizing: 'border-box' }}
                />
              </div>

              <button
                type="submit"
                style={{ width: '100%', padding: '12px', borderRadius: '8px', border: 'none', backgroundColor: '#0284c7', color: '#ffffff', fontWeight: '700', fontSize: '15px', cursor: 'pointer', marginTop: '4px' }}
              >
                {authModal === 'signin' ? 'Sign in' : 'Create account'}
              </button>
            </form>

            {authNotice && (
              <p style={{ marginTop: '12px', padding: '10px', borderRadius: '8px', backgroundColor: '#f0f9ff', color: '#0369a1', fontSize: '12px', textAlign: 'center' }}>
                {authNotice}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// Deterministic ASE 2025 Diastolic Function & Criticality Classification Engine
export function classifyASE2025(params) {
  const {
    ePrimeSeptal,
    ePrimeLateral,
    eVelocity,
    aVelocity,
    trVelocity,
    pasp,
    lavi,
    lars,
    pvSdRatio,
    ivrt,
    lvef,
    rhythm = 'sinus',
    specialCondition = 'none',
  } = params;

  const num = (v) => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v));

  const sep = num(ePrimeSeptal);
  const lat = num(ePrimeLateral);
  const eVel = num(eVelocity);
  const aVel = num(aVelocity);
  const tr = num(trVelocity);
  const pa = num(pasp);
  const lav = num(lavi);
  const strain = num(lars);
  const pvsd = num(pvSdRatio);
  const ivrtVal = num(ivrt);
  const ef = num(lvef);

  const avgEPrime =
    sep !== null && lat !== null ? (sep + lat) / 2 : sep !== null ? sep : lat !== null ? lat : null;

  const avgEEPrime =
    eVel !== null && avgEPrime !== null && avgEPrime > 0 ? Number((eVel / avgEPrime).toFixed(1)) : null;

  const eaRatio =
    eVel !== null && aVel !== null && aVel > 0 ? Number((eVel / aVel).toFixed(2)) : null;

  // Step 1: Three Primary ASE 2025 Markers
  const impairedRelaxation =
    (sep !== null && sep <= 6) ||
    (lat !== null && lat <= 7) ||
    (avgEPrime !== null && avgEPrime <= 6.5);

  const elevatedEEPrime =
    avgEEPrime !== null
      ? avgEEPrime >= 14
      : (sep !== null && eVel !== null && eVel / sep >= 15) ||
        (lat !== null && eVel !== null && eVel / lat >= 13);

  const elevatedTR = (tr !== null && tr >= 2.8) || (pa !== null && pa >= 35);

  const primaryMeasuredCount = [avgEPrime !== null, avgEEPrime !== null, tr !== null || pa !== null].filter(Boolean).length;
  const primaryAbnormalCount = [impairedRelaxation, elevatedEEPrime, elevatedTR].filter(Boolean).length;

  // Step 2: Supplemental Markers for Intermediate Cases
  const abnormalLAVi = lav !== null && lav > 34;
  const abnormalLARS = strain !== null && strain <= 18;
  const abnormalPV = pvsd !== null && pvsd <= 0.67;
  const abnormalIVRT = ivrtVal !== null && ivrtVal <= 70;
  const supplementalAbnormalCount = [abnormalLAVi, abnormalLARS, abnormalPV, abnormalIVRT].filter(Boolean).length;

  // Critical Alerts Check
  const criticalFlags = [];
  if (ef !== null && ef < 35) criticalFlags.push(`Severely reduced LVEF (${ef}%)`);
  if (tr !== null && tr >= 3.4) criticalFlags.push(`Severe pulmonary hypertension (TR ${tr} m/s)`);
  if (eaRatio !== null && eaRatio >= 2.0) criticalFlags.push(`Restrictive filling pattern (E/A ${eaRatio})`);

  // Special Rhythm / Structural Caveats (ASE 2025 Section 15)
  const caveats = [];
  if (rhythm === 'afib') {
    caveats.push('Atrial Fibrillation detected: Mitral A-wave absent; rely on Septal E/e′ ≥ 11, TR ≥ 2.8 m/s, IVRT ≤ 65 ms, and LARS.');
  }
  if (specialCondition !== 'none') {
    caveats.push(`Special population (${specialCondition}): Apply ASE 2025 modified criteria.`);
  }

  // Insufficient Data Check
  if (primaryMeasuredCount < 2 && eaRatio === null) {
    return {
      grade: 'Indeterminate (Incomplete Data)',
      severity: 'warning',
      lapStatus: 'Cannot determine',
      avgEPrime: avgEPrime ? avgEPrime.toFixed(1) : 'N/A',
      avgEEPrime: avgEEPrime ?? 'N/A',
      eaRatio: eaRatio ?? 'N/A',
      reasoning: 'Upload Doppler views (Mitral Inflow E/A, TDI e′, and TR jet) or enter at least 2 primary ASE 2025 parameters.',
      criticalFlags,
      caveats,
    };
  }

  // ASE 2025 Decision Tree
  let grade = 'Indeterminate';
  let severity = 'neutral';
  let lapStatus = 'Indeterminate';
  let reasoning = '';

  if (primaryAbnormalCount === 0 && primaryMeasuredCount >= 2) {
    grade = 'Normal';
    severity = 'normal';
    lapStatus = 'Normal LAP';
    reasoning = 'Primary ASE 2025 markers (annular e′, E/e′, TR velocity) are within normal limits.';
  } else if (impairedRelaxation && !elevatedEEPrime && !elevatedTR && eaRatio !== null && eaRatio <= 0.8 && supplementalAbnormalCount === 0) {
    grade = 'Grade 1';
    severity = 'grade1';
    lapStatus = 'Normal Resting LAP';
    reasoning = `Impaired LV relaxation (e′ reduced) with E/A ≤ 0.8 (${eaRatio}) and normal resting filling pressures.`;
  } else {
    const elevatedLAP =
      primaryAbnormalCount >= 2 ||
      (primaryAbnormalCount >= 1 && supplementalAbnormalCount >= 1) ||
      (elevatedEEPrime && elevatedTR);

    if (!elevatedLAP && impairedRelaxation) {
      if (supplementalAbnormalCount === 0 && (lav !== null || strain !== null || pvsd !== null || ivrtVal !== null)) {
        grade = 'Grade 1';
        severity = 'grade1';
        lapStatus = 'Normal Resting LAP';
        reasoning = 'Impaired LV relaxation with normal supplemental LAP markers (LAVi, LARS, PV S/D, IVRT).';
      } else {
        grade = 'Indeterminate (Needs Step 2 Supplemental)';
        severity = 'warning';
        lapStatus = 'Indeterminate LAP';
        reasoning = 'Impaired relaxation with E/A > 0.8; measure LAVi, LA Reservoir Strain (LARS), or PV S/D to resolve LAP.';
      }
    } else if (elevatedLAP) {
      if (eaRatio !== null && eaRatio >= 2.0) {
        grade = 'Grade 3 (Critical)';
        severity = 'critical';
        lapStatus = 'Markedly Elevated LAP';
        reasoning = `Elevated LAP confirmed with restrictive mitral inflow E/A ≥ 2.0 (${eaRatio}).`;
      } else {
        grade = 'Grade 2';
        severity = 'grade2';
        lapStatus = 'Elevated LAP';
        reasoning = `Elevated LAP confirmed (${primaryAbnormalCount} primary, ${supplementalAbnormalCount} supplemental abnormal) with E/A < 2.0.`;
      }
    }
  }

  if (criticalFlags.length > 0 && severity !== 'critical') {
    severity = 'critical';
  }

  return {
    grade,
    severity,
    lapStatus,
    avgEPrime: avgEPrime ? avgEPrime.toFixed(1) : 'N/A',
    avgEEPrime: avgEEPrime ?? 'N/A',
    eaRatio: eaRatio ?? 'N/A',
    reasoning,
    criticalFlags,
    caveats,
  };
}

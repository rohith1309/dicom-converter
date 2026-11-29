import { NextResponse } from 'next/server';

export async function POST(request) {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: 'GEMINI_API_KEY is not configured in Vercel Preview Environment Variables.' },
        { status: 500 }
      );
    }

    const { images = [], dicomMeta = {} } = await request.json();

    if (!images.length) {
      return NextResponse.json({ error: 'No ultrasound frames provided.' }, { status: 400 });
    }

    const prompt = `You are an expert echocardiography corelab sonographer and cardiologist assistant analyzing de-identified ultrasound frames for a PhD research study under ASE 2025 Diastolic Function Guidelines.

Inspect the attached ultrasound frames (which may include 2D views like A4C/PLAX, Pulsed-Wave Mitral Inflow Doppler, Tissue Doppler Imaging e', Continuous-Wave TR jet, or Strain curves) and any on-screen machine caliper text.

Extract all visible measurements into strict JSON with these exact keys (use null if a value is not visible on screen):
{
  "detectedViews": ["list of views seen, e.g. A4C, MV PW Doppler, TDI Septal, TR CW"],
  "rhythm": "sinus" or "afib",
  "eVelocity": number in cm/s (Mitral E peak velocity, convert m/s to cm/s if needed),
  "aVelocity": number in cm/s (Mitral A peak velocity, convert m/s to cm/s if needed),
  "ePrimeSeptal": number in cm/s (Septal e' velocity),
  "ePrimeLateral": number in cm/s (Lateral e' velocity),
  "trVelocity": number in m/s (Peak Tricuspid Regurgitation velocity),
  "pasp": number in mmHg (Pulmonary Artery Systolic Pressure if shown),
  "lavi": number in mL/m2 (Left Atrial Volume Index),
  "lars": number in % (Left Atrial Reservoir Strain),
  "pvSdRatio": number (Pulmonary Vein S/D ratio),
  "ivrt": number in ms (Isovolumic Relaxation Time),
  "lvef": number in % (Left Ventricular Ejection Fraction),
  "visualFindings": ["concise clinical observations: LV wall thickness, LA size, valve regurgitation, pericardial effusion, wall motion"],
  "criticalAlert": string or null (flag tamponade, severe LV dysfunction, critical stenosis, or restrictive physiology if seen)
}

DICOM metadata context: ${JSON.stringify(dicomMeta)}
Return ONLY valid JSON without markdown fences.`;

    const parts = [{ text: prompt }];
    for (const imgBase64 of images.slice(0, 6)) {
      const cleanBase64 = imgBase64.replace(/^data:image\/\w+;base64,/, '');
      parts.push({
        inline_data: {
          mime_type: 'image/jpeg',
          data: cleanBase64,
        },
      });
    }

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
      }
    );

    const data = await geminiRes.json();
    if (!geminiRes.ok) {
      return NextResponse.json(
        { error: data.error?.message || 'Gemini Vision API request failed.' },
        { status: geminiRes.status }
      );
    }

    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(rawText);

    return NextResponse.json({ extracted: parsed });
  } catch (err) {
    return NextResponse.json(
      { error: err.message || 'Failed to analyze echo frames.' },
      { status: 500 }
    );
  }
}

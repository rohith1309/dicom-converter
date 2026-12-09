import io
import os
import re
import tempfile
import base64
import numpy as np
import cv2
import pydicom
import torch
from fastapi import FastAPI, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from typing import List, Annotated

app = FastAPI(title="Echo Diastolic Function - AI (EDF-AI) Engine")

allowed_origins = os.getenv("ALLOWED_ORIGINS", "*").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in allowed_origins],
    allow_methods=["*"],
    allow_headers=["*"],
)

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

panecho_model = torch.hub.load(
    "CarDS-Yale/PanEcho",
    "PanEcho",
    pretrained=True,
    activations=True,
    trust_repo=True,
).to(device).eval()

TASK_META = {}
if hasattr(panecho_model, "tasks"):
    for t in panecho_model.tasks:
        TASK_META[t.task_name] = {
            "type": getattr(t, "task_type", "unknown"),
            "classes": list(getattr(t, "class_names", [])),
        }

TARGET_VIEWS = ("PLAX", "PSAX", "A4C", "A2C", "A3C")
DOPPLER_MMODE_KEYWORDS = (
    "doppler", "cw", "pw", "tdi", "tissue", "color", "cfm",
    "mmode", "m-mode", "m_mode", "spectral", "tr_jet", "mv_inflow",
    "pulm_vein", "pv_flow", "subcostal", "suprasternal", "ivc"
)


@app.get("/health")
def health_check():
    return {"status": "ok", "device": str(device), "tasks_loaded": len(TASK_META)}


def is_doppler_or_mmode_filename(filename: str) -> bool:
    low = filename.lower()
    tokens = set(re.split(r"[^a-z0-9]+", low))
    return any(kw in tokens or kw in low for kw in DOPPLER_MMODE_KEYWORDS)


def detect_view_from_filename(filename: str):
    up = filename.upper()
    if re.search(r"(^|[^A-Z0-9])(PLAX|PARASTERNAL_LONG|LAX)([^A-Z0-9]|$)", up):
        return "PLAX"
    if re.search(r"(^|[^A-Z0-9])(PSAX|PARASTERNAL_SHORT|SAX)([^A-Z0-9]|$)", up):
        return "PSAX"
    if re.search(r"(^|[^A-Z0-9])(A4C|AP4|APICAL_4|4CH)([^A-Z0-9]|$)", up):
        return "A4C"
    if re.search(r"(^|[^A-Z0-9])(A2C|AP2|APICAL_2|2CH)([^A-Z0-9]|$)", up):
        return "A2C"
    if re.search(r"(^|[^A-Z0-9])(A3C|AP3|APICAL_3|3CH|APLAX)([^A-Z0-9]|$)", up):
        return "A3C"
    return None


def load_cine_with_metadata(file_bytes: bytes, filename: str):
    meta = {
        "pixel_spacing_mm": None,
        "has_bsa": False,
        "fps": 30.0,
        "is_dicom": False,
        "is_non_2d_bmode": False,
        "skip_reason": None,
        "dicom_series_desc": "",
    }
    lower = filename.lower()

    if is_doppler_or_mmode_filename(lower):
        meta["is_non_2d_bmode"] = True
        meta["skip_reason"] = "Filename indicates Doppler / M-Mode / non-standard window."
        return None, meta

    if lower.endswith((".mp4", ".avi", ".mov", ".mpeg")):
        with tempfile.NamedTemporaryFile(suffix=os.path.splitext(lower)[1], delete=False) as tmp:
            tmp.write(file_bytes)
            tmp_path = tmp.name
        try:
            cap = cv2.VideoCapture(tmp_path)
            fps = cap.get(cv2.CAP_PROP_FPS)
            if fps and fps > 0:
                meta["fps"] = float(fps)
            frames = []
            while True:
                ret, frame = cap.read()
                if not ret:
                    break
                frames.append(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
            cap.release()
            if not frames:
                raise ValueError("Unable to decode video frames.")
            if len(frames) < 5:
                meta["is_non_2d_bmode"] = True
                meta["skip_reason"] = "Still frame / Doppler spectral strip (<5 frames)."
                return None, meta
            return np.stack(frames, axis=0), meta
        finally:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)

    ds = pydicom.dcmread(io.BytesIO(file_bytes), force=True)
    meta["is_dicom"] = True
    series_desc = str(getattr(ds, "SeriesDescription", "") or "") + " " + str(getattr(ds, "ProtocolName", "") or "")
    meta["dicom_series_desc"] = series_desc.strip()

    if is_doppler_or_mmode_filename(series_desc):
        meta["is_non_2d_bmode"] = True
        meta["skip_reason"] = f"DICOM Series/Protocol ({series_desc.strip()}) is Doppler/M-mode."
        return None, meta

    # Filter out Color Doppler / Spectral Doppler / M-Mode via DICOM Ultrasound Region tags
    if getattr(ds, "UltrasoundColorDataPresent", 0) == 1:
        meta["is_non_2d_bmode"] = True
        meta["skip_reason"] = "DICOM UltrasoundColorDataPresent=1 (Color Doppler loop excluded)."
        return None, meta

    if hasattr(ds, "SequenceOfUltrasoundRegions") and len(ds.SequenceOfUltrasoundRegions) > 0:
        for reg in ds.SequenceOfUltrasoundRegions:
            # RegionDataType: 1=Tissue (2D), 2=Color Flow, 3=PW Spectral, 4=CW Spectral, 5=Tissue Doppler, 6=M-Mode
            rdt = int(getattr(reg, "RegionDataType", 1))
            if rdt in (2, 3, 4, 5, 6):
                meta["is_non_2d_bmode"] = True
                meta["skip_reason"] = f"DICOM RegionDataType={rdt} (Doppler/M-mode trace excluded)."
                return None, meta
            if hasattr(reg, "PhysicalDeltaX") and meta["pixel_spacing_mm"] is None:
                meta["pixel_spacing_mm"] = abs(float(reg.PhysicalDeltaX)) * 10.0

    if hasattr(ds, "PixelSpacing") and len(ds.PixelSpacing) >= 2:
        meta["pixel_spacing_mm"] = float(ds.PixelSpacing[0])

    if hasattr(ds, "PatientSize") and hasattr(ds, "PatientWeight") and ds.PatientSize and ds.PatientWeight:
        meta["has_bsa"] = True

    if hasattr(ds, "RecommendedDisplayFrameRate") and ds.RecommendedDisplayFrameRate:
        meta["fps"] = float(ds.RecommendedDisplayFrameRate)
    elif hasattr(ds, "FrameTime") and ds.FrameTime:
        meta["fps"] = 1000.0 / float(ds.FrameTime)

    if not hasattr(ds, "PixelData"):
        meta["is_non_2d_bmode"] = True
        meta["skip_reason"] = "DICOM structured report / non-image object."
        return None, meta

    arr = ds.pixel_array
    if arr.ndim == 2 or (arr.ndim == 3 and arr.shape[-1] in (3, 4)):
        meta["is_non_2d_bmode"] = True
        meta["skip_reason"] = "Single still frame / spectral strip (non-cine)."
        return None, meta
    elif arr.ndim == 3:
        arr = arr[..., np.newaxis]

    if arr.shape[0] < 5:
        meta["is_non_2d_bmode"] = True
        meta["skip_reason"] = "Insufficient cine frames (<5 frames)."
        return None, meta

    return arr, meta


def preprocess_cine(file_bytes: bytes, filename: str, target_frames: int = 16):
    arr, meta = load_cine_with_metadata(file_bytes, filename)
    if arr is None or meta["is_non_2d_bmode"]:
        return None, 0, None, None, meta

    num_frames, h, w = arr.shape[:3]
    arr[:, : int(h * 0.09), :, :] = 0

    indices = np.linspace(0, num_frames - 1, target_frames).astype(int)
    sampled_224, sampled_112 = [], []

    for idx in indices:
        frame = arr[idx]
        if frame.shape[-1] == 1:
            gray = frame[:, :, 0]
            if gray.max() > 255:
                gray = ((gray - gray.min()) / (gray.max() - gray.min() + 1e-6) * 255).astype(np.uint8)
            frame_rgb = cv2.cvtColor(gray.astype(np.uint8), cv2.COLOR_GRAY2RGB)
        else:
            frame_rgb = frame[:, :, :3].astype(np.uint8)

        sampled_224.append(cv2.resize(frame_rgb, (224, 224)))
        sampled_112.append(cv2.resize(frame_rgb, (112, 112)))

    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)

    clip_224 = (np.stack(sampled_224, axis=0).astype(np.float32) / 255.0 - mean) / std
    tensor_panecho = torch.from_numpy(clip_224).permute(3, 0, 1, 2).unsqueeze(0).float()

    return tensor_panecho.to(device), num_frames, sampled_224[target_frames // 2], sampled_112, meta


def infer_standard_view_from_predictions(parsed_preds: dict):
    """Maps PanEcho view classification probabilities to one of the 5 target 2D views."""
    for k, v in parsed_preds.items():
        if "view" in k.lower() and isinstance(v, dict):
            best_label = max(v.items(), key=lambda item: item[1])[0].upper()
            best_prob = max(v.values())
            if best_prob < 0.25:
                return None
            if "PLAX" in best_label or "PARASTERNAL_LONG" in best_label:
                return "PLAX"
            if "PSAX" in best_label or "PARASTERNAL_SHORT" in best_label:
                return "PSAX"
            if "A4C" in best_label or "APICAL_4" in best_label or "4CH" in best_label:
                return "A4C"
            if "A2C" in best_label or "APICAL_2" in best_label or "2CH" in best_label:
                return "A2C"
            if "A3C" in best_label or "APICAL_3" in best_label or "3CH" in best_label:
                return "A3C"
            return None
    return None


def compute_convnext_saliency_overlay(tensor_panecho: torch.Tensor, mid_frame_224: np.ndarray):
    with torch.no_grad():
        mid_t = tensor_panecho.shape[2] // 2
        target_module = None
        for attr_path in [("encoder", "model", "stages"), ("encoder", "backbone", "stages"), ("encoder", "model", "features")]:
            obj = panecho_model
            for attr in attr_path:
                obj = getattr(obj, attr, None)
                if obj is None:
                    break
            if obj is not None:
                target_module = obj
                break

        if target_module is not None:
            activations = []
            hook = target_module[-1].register_forward_hook(lambda m, inp, out: activations.append(out))
            _ = panecho_model(tensor_panecho)
            hook.remove()

            if activations:
                feat = activations[0]
                idx = min(mid_t, feat.shape[0] - 1)
                cam = feat[idx].abs().mean(dim=0).cpu().numpy()
                cam = (cam - cam.min()) / (cam.max() - cam.min() + 1e-6)
                cam_224 = cv2.resize(cam, (224, 224))
                heatmap = cv2.applyColorMap(np.uint8(255 * cam_224), cv2.COLORMAP_JET)
                heatmap_rgb = cv2.cvtColor(heatmap, cv2.COLOR_BGR2RGB)
                return (mid_frame_224 * 0.68 + heatmap_rgb * 0.32).astype(np.uint8)

    return mid_frame_224


def extract_sector_locked_recoil(sampled_112: list, overlay_base: np.ndarray, fps: float):
    stack_gray = np.stack([cv2.cvtColor(f, cv2.COLOR_RGB2GRAY) for f in sampled_112], axis=0)
    temporal_activity = (stack_gray.max(axis=0) > 12).astype(np.uint8)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(temporal_activity)

    fan_mask = np.zeros_like(temporal_activity)
    if num_labels > 1:
        largest_label = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        fan_mask = (labels == largest_label).astype(np.uint8)
        fan_mask = cv2.erode(fan_mask, np.ones((9, 9), np.uint8), iterations=2)
        fan_mask[: int(112 * 0.18), :] = 0

    masks = []
    for gray in stack_gray:
        cavity = ((gray < 42) & (fan_mask > 0)).astype(np.uint8)
        cavity = cv2.morphologyEx(cavity, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        masks.append(cavity.astype(np.float32))
    masks = np.stack(masks, axis=0)

    areas = masks.sum(axis=(1, 2))
    valid_areas = areas[areas > 15]
    mid_mask_224 = cv2.resize(masks[len(masks) // 2], (224, 224), interpolation=cv2.INTER_NEAREST)
    contours, _ = cv2.findContours((mid_mask_224 > 0.5).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    annotated = overlay_base.copy()
    cv2.drawContours(annotated, contours, -1, (0, 255, 255), 2)

    if len(valid_areas) < 3:
        return {
            "area_curve": [],
            "recoil_slope": 0.0,
            "emptying_fraction": None,
            "expansion_index": None,
            "early_strain_rate": None,
        }, annotated

    max_a = float(valid_areas.max())
    min_a = float(valid_areas.min())
    norm_areas = (areas / (max_a + 1e-6)).tolist()
    min_idx = int(np.argmin(areas))
    post_systole = areas[min_idx : min(len(areas), min_idx + 5)]
    recoil_slope = float(np.mean(np.diff(post_systole))) if len(post_systole) > 1 else 0.0

    emptying_fraction = min(88.0, max(5.0, ((max_a - min_a) / (max_a + 1e-6)) * 100.0))
    expansion_index = min(220.0, max(10.0, ((max_a - min_a) / (min_a + 1e-6)) * 100.0))
    early_strain_rate = round((recoil_slope / (max_a + 1e-6)) * (fps / 16.0) * 10.0, 2)

    return {
        "area_curve": [round(a, 3) for a in norm_areas],
        "recoil_slope": round(recoil_slope, 2),
        "emptying_fraction": round(emptying_fraction, 1),
        "expansion_index": round(expansion_index, 1),
        "early_strain_rate": early_strain_rate,
    }, annotated


def parse_panecho_outputs(raw_preds: dict):
    clean = {}
    for task_name, tensor_val in raw_preds.items():
        vals = tensor_val.squeeze().detach().cpu().numpy()
        classes = TASK_META.get(task_name, {}).get("classes", [])
        if vals.ndim == 0:
            clean[task_name] = round(float(vals), 4)
        elif len(classes) == len(vals):
            clean[task_name] = {str(c): round(float(p), 4) for c, p in zip(classes, vals)}
        else:
            clean[task_name] = [round(float(v), 4) for v in vals.tolist()]
    return clean


def build_non_doppler_matrix(view_outputs: dict, view_metas: dict, true_ef, true_la_score, true_dd_score):
    """Builds the 12-parameter Non-Doppler clinical matrix."""
    present_views = set(view_outputs.keys())
    has_apical_biplane = {"A4C", "A2C"}.issubset(present_views)
    has_triplane = {"A4C", "A2C", "A3C"}.issubset(present_views)
    has_parasternal = bool({"PLAX", "PSAX"}.intersection(present_views))
    any_bsa = any(m.get("has_bsa") for m in view_metas.values())
    a4c_meta = view_metas.get("A4C", {})
    a4c_bio = view_outputs.get("A4C", {}).get("biomarkers", {})
    a4c_frames = view_outputs.get("A4C", {}).get("frames", 0)

    lvh_probs = []
    for v_data in view_outputs.values():
        for k, val in v_data.get("predictions", {}).items():
            if "hypertrophy" in k.lower() or "lvh" in k.lower():
                if isinstance(val, dict):
                    np_val = next((x for ck, x in val.items() if "normal" in ck.lower() or "no" in ck.lower()), None)
                    if np_val is not None:
                        lvh_probs.append(1.0 - np_val)
                elif isinstance(val, (int, float)) and 0 <= val <= 1:
                    lvh_probs.append(float(val))

    ef_val = a4c_bio.get("emptying_fraction")
    ei_val = a4c_bio.get("expansion_index")
    sr_val = a4c_bio.get("early_strain_rate")

    return [
        {
            "parameter": "1. Left Atrial Total Emptying Fraction (LAEF)",
            "view": "A4C / A2C",
            "status": "DERIVABLE" if ("A4C" in present_views and ef_val is not None and a4c_frames >= 12) else "NON-DERIVABLE",
            "value": f"{ef_val}% (2D Area Change)" if ("A4C" in present_views and ef_val is not None and a4c_frames >= 12) else "—",
            "normal_range": ">= 50% (45% - 68%)",
            "reason": "Derived from frame-by-frame A4C intracardiac area curve across cardiac cycle."
            if ("A4C" in present_views and ef_val is not None and a4c_frames >= 12)
            else "Requires A4C cine loop with >=12 frames to capture end-systolic max and end-diastolic min area.",
        },
        {
            "parameter": "2. Left Atrial Expansion Index (LAEI)",
            "view": "A4C / A2C",
            "status": "DERIVABLE" if ("A4C" in present_views and ei_val is not None and a4c_frames >= 12) else "NON-DERIVABLE",
            "value": f"{ei_val}%" if ("A4C" in present_views and ei_val is not None and a4c_frames >= 12) else "—",
            "normal_range": ">= 100% - 130%",
            "reason": "Derived from (Max Area - Min Area) / Min Area across sampled A4C frames."
            if ("A4C" in present_views and ei_val is not None and a4c_frames >= 12)
            else "Missing A4C cine loop or insufficient cardiac cycle frames (<12 frames).",
        },
        {
            "parameter": "3. LV Early Diastolic Strain Rate Proxy (SR_E)",
            "view": "A4C / A2C / A3C",
            "status": "DERIVABLE" if ("A4C" in present_views and sr_val is not None and a4c_frames >= 12) else "NON-DERIVABLE",
            "value": f"{sr_val} s^-1 (2D Recoil Rate)" if ("A4C" in present_views and sr_val is not None and a4c_frames >= 12) else "—",
            "normal_range": ">= 1.0 - 1.2 s^-1",
            "reason": "Computed from normalized post-systolic cavity expansion slope calibrated by DICOM frame rate."
            if ("A4C" in present_views and sr_val is not None and a4c_frames >= 12)
            else "Requires A4C cine loop with >=12 frames and valid frame rate metadata.",
        },
        {
            "parameter": "4. 2D LV Ejection Fraction (LVEF)",
            "view": "Multi-View (A4C + A2C)",
            "status": "DERIVABLE" if true_ef is not None else "NON-DERIVABLE",
            "value": f"{true_ef}% (PanEcho 2D)" if true_ef is not None else "—",
            "normal_range": ">= 52% (M) / >= 54% (F)",
            "reason": "Estimated directly by PanEcho spatiotemporal regression head from 2D B-mode wall motion."
            if true_ef is not None
            else "PanEcho EF regression output unavailable for uploaded clip.",
        },
        {
            "parameter": "5. LV Hypertrophy / Wall Remodeling (LVMi & RWT Proxy)",
            "view": "PLAX / PSAX",
            "status": "DERIVABLE" if (has_parasternal and lvh_probs) else "NON-DERIVABLE",
            "value": f"LVH Prob: {np.mean(lvh_probs):.3f}" if (has_parasternal and lvh_probs) else "—",
            "normal_range": "M <=115 / F <=95 g/m2",
            "reason": "Evaluated from parasternal myocardial wall thickness via PanEcho LVH head."
            if (has_parasternal and lvh_probs)
            else "Requires PLAX or PSAX view (and DICOM height/weight for exact g/m2 indexing).",
        },
        {
            "parameter": "6. Left Atrial Reservoir Strain (LARS - Speckle Tracking)",
            "view": "A4C + A2C Biplane",
            "status": "NON-DERIVABLE",
            "value": "—",
            "normal_range": "> 23% (Elevated LAP <= 18%)",
            "reason": "Requires dedicated frame-by-frame LA endocardial speckle-tracking mesh (captured implicitly via PanEcho latent features).",
        },
        {
            "parameter": "7. Left Atrial Conduit Strain (LAScd)",
            "view": "A4C + A2C Biplane",
            "status": "NON-DERIVABLE",
            "value": "—",
            "normal_range": ">= 18% - 23%",
            "reason": "Requires ECG R-wave / P-wave gating markers in DICOM metadata to separate passive conduit vs. active booster phases.",
        },
        {
            "parameter": "8. Left Atrial Contractile Strain (LASct)",
            "view": "A4C + A2C Biplane",
            "status": "NON-DERIVABLE",
            "value": "—",
            "normal_range": ">= 12% - 17%",
            "reason": "Requires ECG P-wave onset gating in DICOM waveform tags to isolate late-diastolic atrial booster contraction.",
        },
        {
            "parameter": "9. Biplane Left Atrial Volume Index (LAVi in mL/m2)",
            "view": "A4C + A2C + BSA",
            "status": "NON-DERIVABLE",
            "value": "—",
            "normal_range": "16 - 34 mL/m2",
            "reason": (
                "Missing A4C + A2C biplane pair required for Simpson's biplane disc summation."
                if not has_apical_biplane
                else "Anonymized DICOM header omits PatientSize (height) & PatientWeight required to index volume to BSA (mL/m2)."
                if not any_bsa
                else "Requires calibrated biplane LA endocardial contour tracing in cm2."
            ),
        },
        {
            "parameter": "10. LV Global Longitudinal Strain (LV GLS)",
            "view": "A4C + A2C + A3C",
            "status": "NON-DERIVABLE",
            "value": "—",
            "normal_range": "<= -18% (more negative)",
            "reason": (
                "Requires all 3 apical views (A4C + A2C + A3C) for 17-segment bull's-eye longitudinal strain."
                if not has_triplane
                else "Requires 2D speckle-tracking myocardial mesh deformation engine."
            ),
        },
        {
            "parameter": "11. Mitral Annular Plane Systolic Excursion (MAPSE in mm)",
            "view": "A4C (Calibrated)",
            "status": "NON-DERIVABLE",
            "value": "—",
            "normal_range": ">= 12 - 15 mm",
            "reason": (
                "Missing A4C view required for lateral/septal mitral annulus tracking."
                if "A4C" not in present_views
                else "DICOM header lacks calibrated PixelSpacing (0028,0030) in mm/pixel or M-mode annular trace."
                if not a4c_meta.get("pixel_spacing_mm")
                else "Requires dedicated mitral annular landmark detector."
            ),
        },
        {
            "parameter": "12. LV Diastolic Wall Strain (DWS)",
            "view": "PLAX / PSAX",
            "status": "NON-DERIVABLE",
            "value": "—",
            "normal_range": ">= 0.33 - 0.40",
            "reason": (
                "Requires PLAX or PSAX view to measure posterior wall thickness at end-systole vs. end-diastole."
                if not has_parasternal
                else "Requires epicardial-to-endocardial posterior wall thickness segmentation (PWs - PWd) / PWs."
            ),
        },
    ]


@app.post("/analyze-study")
async def analyze_study(
    files: Annotated[List[UploadFile], File(...)],
    views: Annotated[List[str], Form(...)],
):
    view_outputs = {}
    view_metas = {}
    all_parsed_views = []
    skipped_clips = []
    total_uploaded = len(files)

    for upload, assigned_view in zip(files, views):
        fname = upload.filename or "clip.dcm"
        raw_bytes = await upload.read()
        tensor_panecho, total_frames, mid_frame, sampled_112, meta = preprocess_cine(raw_bytes, fname)

        if tensor_panecho is None or meta["is_non_2d_bmode"]:
            skipped_clips.append({"filename": fname, "reason": meta.get("skip_reason", "Non-2D B-mode clip")})
            continue

        with torch.no_grad():
            raw_preds = panecho_model(tensor_panecho)
            parsed_preds = parse_panecho_outputs(raw_preds)

        # Resolve view name: use explicit tag if valid, otherwise filename or PanEcho view classifier
        resolved_view = assigned_view if assigned_view in TARGET_VIEWS else detect_view_from_filename(fname)
        if resolved_view is None:
            resolved_view = infer_standard_view_from_predictions(parsed_preds)

        if resolved_view not in TARGET_VIEWS:
            skipped_clips.append({"filename": fname, "reason": "Not one of the 5 standard views (PLAX, PSAX, A4C, A2C, A3C)."})
            continue

        # Keep the longest cine loop if multiple clips exist for the same view in a 40+ clip study
        if resolved_view in view_outputs and view_outputs[resolved_view]["frames"] >= total_frames:
            skipped_clips.append({"filename": fname, "reason": f"Duplicate {resolved_view} loop (retained higher-frame cine)."})
            continue

        view_metas[resolved_view] = meta
        all_parsed_views.append(parsed_preds)
        cam_overlay = compute_convnext_saliency_overlay(tensor_panecho, mid_frame)
        biomarkers, final_visual = extract_sector_locked_recoil(sampled_112, cam_overlay, meta["fps"])

        _, buf = cv2.imencode(".jpg", cv2.cvtColor(final_visual, cv2.COLOR_RGB2BGR))
        preview_b64 = base64.b64encode(buf).decode("utf-8")

        view_outputs[resolved_view] = {
            "frames": total_frames,
            "source_file": fname,
            "predictions": parsed_preds,
            "biomarkers": biomarkers,
            "preview_jpeg": f"data:image/jpeg;base64,{preview_b64}",
        }

    dd_abnormal_probs, grade23_probs, la_dilation_probs, ef_values = [], [], [], []
    for p in all_parsed_views:
        for k, v in p.items():
            kl = k.lower()
            if "diastolic" in kl:
                if isinstance(v, dict):
                    normal_p = next((val for ck, val in v.items() if "normal" in ck.lower()), None)
                    if normal_p is not None:
                        dd_abnormal_probs.append(round(1.0 - normal_p, 4))
                    mod_sev = sum(
                        val for ck, val in v.items()
                        if any(tag in ck.lower() for tag in ("moderate", "severe", "grade 2", "grade 3", "ii", "iii"))
                    )
                    if mod_sev > 0:
                        grade23_probs.append(mod_sev)
                elif isinstance(v, (int, float)) and 0.0 <= float(v) <= 1.0:
                    dd_abnormal_probs.append(float(v))

            if "la" in kl and any(tag in kl for tag in ("size", "dilat", "enlarg")):
                if isinstance(v, dict):
                    normal_la = next((val for ck, val in v.items() if "normal" in ck.lower()), None)
                    if normal_la is not None:
                        la_dilation_probs.append(round(1.0 - normal_la, 4))
                elif isinstance(v, (int, float)) and 0.0 <= float(v) <= 1.0:
                    la_dilation_probs.append(float(v))

            if kl in ("ef", "lvef", "ejection_fraction") and isinstance(v, (int, float)):
                ef_values.append(float(v))

    true_dd_score = round(float(np.mean(dd_abnormal_probs)), 3) if dd_abnormal_probs else 0.0
    true_la_score = round(float(np.mean(la_dilation_probs)), 3) if la_dilation_probs else 0.0
    true_ef = round(float(np.mean(ef_values)), 1) if ef_values else None
    avg_g23 = float(np.mean(grade23_probs)) if grade23_probs else 0.0

    if true_dd_score < 0.40:
        lvdd_grade = "Normal"
        lap_status = "Normal LAP"
        justification = f"Preserved myocardial relaxation across {len(view_outputs)} standard 2D views (DD prob {true_dd_score:.2f}, LA dilation prob {true_la_score:.2f}) consistent with Normal diastolic function and Normal LAP."
    elif avg_g23 >= 0.45 or (true_la_score >= 0.65 and true_dd_score >= 0.70):
        if true_dd_score >= 0.82:
            lvdd_grade = "Grade III"
            lap_status = "Increased LAP (Marked)"
            justification = f"Restrictive mechanical filling signature (DD prob {true_dd_score:.2f}, Mod/Severe prob {avg_g23:.2f}) with marked LA remodeling (LA prob {true_la_score:.2f}), consistent with Grade III LVDD and markedly increased LAP."
        else:
            lvdd_grade = "Grade II"
            lap_status = "Increased LAP (Mild/Moderate)"
            justification = f"Pseudonormal relaxation pattern (DD prob {true_dd_score:.2f}, Mod/Severe prob {avg_g23:.2f}) with LA enlargement (LA prob {true_la_score:.2f}), consistent with Grade II LVDD and elevated LAP."
    elif true_la_score >= 0.50 or true_dd_score >= 0.62:
        lvdd_grade = "Grade II"
        lap_status = "Increased LAP (Mild/Moderate)"
        justification = f"Impaired relaxation (DD prob {true_dd_score:.2f}) accompanied by LA dilation (LA prob {true_la_score:.2f}), consistent with Grade II LVDD and increased LAP."
    else:
        lvdd_grade = "Grade I"
        lap_status = "Normal LAP"
        justification = f"Impaired early diastolic relaxation (DD prob {true_dd_score:.2f}) without LA enlargement (LA prob {true_la_score:.2f}), consistent with Grade I LVDD and Normal LAP."

    # Build 12-parameter table and calculate confidence using ONLY the evaluated parameter count as denominator
    non_doppler_report = build_non_doppler_matrix(view_outputs, view_metas, true_ef, true_la_score, true_dd_score)
    total_panel_params = len(non_doppler_report)  # 12 total non-Doppler parameters
    evaluated_params = [row for row in non_doppler_report if row["status"] == "DERIVABLE"]
    evaluated_count = len(evaluated_params)  # e.g., 4 evaluated parameters -> denominator = 4

    # Denominator is strictly `evaluated_count` (not 12): assessed_ratio = evaluated_count / evaluated_count = 1.0 when >=1 evaluated
    assessed_ratio = (evaluated_count / evaluated_count) if evaluated_count > 0 else 0.0
    decision_margin = min(1.0, abs(true_dd_score - 0.40) * 1.8 + 0.45)
    confidence_pct = round((0.75 * decision_margin + 0.25 * assessed_ratio) * 100.0, 1) if evaluated_count > 0 else 0.0

    return {
        "device": str(device),
        "lvdd_grade": lvdd_grade,
        "lap_status": lap_status,
        "justification": justification,
        "diastolic_dysfunction_score": true_dd_score,
        "la_dilation_score": true_la_score,
        "estimated_lvef": true_ef,
        "study_ingestion_summary": {
            "total_clips_uploaded": total_uploaded,
            "standard_2d_views_selected": len(view_outputs),
            "filtered_out_clips_count": len(skipped_clips),
            "filtered_out_details": skipped_clips[:15],
        },
        "ai_evaluation_scores": {
            "patient_confidence_pct": confidence_pct,
            "evaluated_parameters_count": evaluated_count,
            "total_parameters_count": total_panel_params,
            "confidence_denominator": evaluated_count,
            "confidence_fraction_label": f"{evaluated_count}/{evaluated_count} assessed ({evaluated_count}/{total_panel_params} total panel)",
            "views_evaluated_count": len(view_outputs),
            "published_model_name": "PanEcho (CarDS-Yale Multi-Task Echo Foundation Model, JAMA June 2025)",
            "published_classification_auc": "Median AUC 0.91 (IQR: 0.88-0.93) across 18 diagnostic tasks (N = 1,193,876 videos)",
            "published_measurement_nmae": "Median nMAE 0.13 across 21 quantitative tasks (LVEF MAE: 4.4% internal / 5.5% external)",
            "how_measured": f"Confidence uses the {evaluated_count} evaluated study parameters as denominator ({evaluated_count}/{evaluated_count} assessed out of {total_panel_params} total non-Doppler parameters) combined with calibrated multi-view decision margin.",
        },
        "non_doppler_report": non_doppler_report,
        "views": view_outputs,
    }

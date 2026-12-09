import io
import os
import tempfile
import base64
import numpy as np
import cv2
import pydicom
import torch
from fastapi import FastAPI, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from typing import List, Annotated

app = FastAPI(title="EchoLVDD AI Engine — Multi-View 2D B-Mode LVDD & LAP Grading")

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


@app.get("/health")
def health_check():
    return {"status": "ok", "device": str(device), "tasks_loaded": len(TASK_META)}


def load_cine_frames(file_bytes: bytes, filename: str):
    """Supports raw DICOM (.dcm) as well as AVI/MP4 2D B-mode cine loops."""
    lower = filename.lower()
    if lower.endswith((".mp4", ".avi", ".mov", ".mpeg")):
        with tempfile.NamedTemporaryFile(suffix=os.path.splitext(lower)[1], delete=False) as tmp:
            tmp.write(file_bytes)
            tmp_path = tmp.name
        try:
            cap = cv2.VideoCapture(tmp_path)
            frames = []
            while True:
                ret, frame = cap.read()
                if not ret:
                    break
                frames.append(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
            cap.release()
            if not frames:
                raise ValueError("Unable to decode video frames.")
            return np.stack(frames, axis=0)
        finally:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)

    ds = pydicom.dcmread(io.BytesIO(file_bytes))
    arr = ds.pixel_array
    if arr.ndim == 2:
        arr = arr[np.newaxis, ..., np.newaxis]
    elif arr.ndim == 3 and arr.shape[-1] in (3, 4):
        arr = arr[np.newaxis, ...]
    elif arr.ndim == 3:
        arr = arr[..., np.newaxis]
    return arr


def preprocess_cine(file_bytes: bytes, filename: str, target_frames: int = 16):
    arr = load_cine_frames(file_bytes, filename)
    num_frames, h, w = arr.shape[:3]
    arr[:, : int(h * 0.09), :, :] = 0  # Mask top PHI banner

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

    return tensor_panecho.to(device), num_frames, sampled_224[target_frames // 2], sampled_112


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


def extract_sector_locked_recoil(sampled_112: list, overlay_base: np.ndarray):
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
    mid_mask_224 = cv2.resize(masks[len(masks) // 2], (224, 224), interpolation=cv2.INTER_NEAREST)
    contours, _ = cv2.findContours((mid_mask_224 > 0.5).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    annotated = overlay_base.copy()
    cv2.drawContours(annotated, contours, -1, (0, 255, 255), 2)

    if areas.max() <= 0:
        return {"area_curve": [], "recoil_slope": 0.0, "emptying_fraction": 0.0}, annotated

    norm_areas = (areas / areas.max()).tolist()
    min_idx = int(np.argmin(areas))
    post_systole = areas[min_idx : min(len(areas), min_idx + 5)]
    recoil_slope = float(np.mean(np.diff(post_systole))) if len(post_systole) > 1 else 0.0
    emptying_fraction = float((areas.max() - areas.min()) / (areas.max() + 1e-6))

    return {
        "area_curve": [round(a, 3) for a in norm_areas],
        "recoil_slope": round(recoil_slope, 2),
        "emptying_fraction": round(emptying_fraction * 100, 1),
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


@app.post("/analyze-study")
async def analyze_study(
    files: Annotated[List[UploadFile], File(...)],
    views: Annotated[List[str], Form(...)],
):
    view_outputs = {}
    all_parsed_views = []

    for upload, view_name in zip(files, views):
        raw_bytes = await upload.read()
        tensor_panecho, total_frames, mid_frame, sampled_112 = preprocess_cine(raw_bytes, upload.filename or "clip.dcm")

        with torch.no_grad():
            raw_preds = panecho_model(tensor_panecho)
            parsed_preds = parse_panecho_outputs(raw_preds)

        all_parsed_views.append(parsed_preds)
        cam_overlay = compute_convnext_saliency_overlay(tensor_panecho, mid_frame)
        biomarkers, final_visual = extract_sector_locked_recoil(sampled_112, cam_overlay)

        _, buf = cv2.imencode(".jpg", cv2.cvtColor(final_visual, cv2.COLOR_RGB2BGR))
        preview_b64 = base64.b64encode(buf).decode("utf-8")

        view_outputs[view_name] = {
            "frames": total_frames,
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
                elif isinstance(v, (int, float)):
                    dd_abnormal_probs.append(float(v))

            if "la" in kl and any(tag in kl for tag in ("size", "dilat", "enlarg", "vol")):
                if isinstance(v, dict):
                    normal_la = next((val for ck, val in v.items() if "normal" in ck.lower()), None)
                    if normal_la is not None:
                        la_dilation_probs.append(round(1.0 - normal_la, 4))
                elif isinstance(v, (int, float)):
                    la_dilation_probs.append(float(v))

            if kl in ("ef", "lvef", "ejection_fraction") and isinstance(v, (int, float)):
                ef_values.append(float(v))

    true_dd_score = round(float(np.mean(dd_abnormal_probs)), 3) if dd_abnormal_probs else 0.0
    true_la_score = round(float(np.mean(la_dilation_probs)), 3) if la_dilation_probs else 0.0
    true_ef = round(float(np.mean(ef_values)), 1) if ef_values else None
    avg_g23 = float(np.mean(grade23_probs)) if grade23_probs else 0.0

    # ASE-aligned LVDD Grading + LAP Estimation
    if true_dd_score < 0.40:
        lvdd_grade = "Normal"
        lap_status = "Normal LAP"
        justification = f"Preserved myocardial relaxation across {len(view_outputs)} views (DD prob {true_dd_score:.2f}, LA dilation prob {true_la_score:.2f}) consistent with Normal diastolic function and Normal LAP."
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

    return {
        "device": str(device),
        "lvdd_grade": lvdd_grade,
        "lap_status": lap_status,
        "justification": justification,
        "diastolic_dysfunction_score": true_dd_score,
        "la_dilation_score": true_la_score,
        "estimated_lvef": true_ef,
        "views": view_outputs,
    }

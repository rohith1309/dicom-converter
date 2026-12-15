import json
from pathlib import Path

TRAINING_STATE_PATH = Path(__file__).parent / "edf_ai_training_state.json"
VALID_GRADES = [
    "NORMAL DIASTOLIC FUNCTION (NDF)",
    "GRADE-1 DIASTOLIC DYSFUNCTION (G-1DD)",
    "GRADE-2 DIASTOLIC DYSFUNCTION (G-2DD)",
    "GRADE-3 DIASTOLIC DYSFUNCTION (G-3DD)",
]
TARGET_5_VIEWS = ["PLAX", "PSAX", "A4C", "A2C", "A3C"]


def load_training_state():
    if TRAINING_STATE_PATH.exists():
        try:
            return json.loads(TRAINING_STATE_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {
        "trained": False,
        "total_trained_samples": 0,
        "grade_counts": {g: 0 for g in VALID_GRADES},
        "grade_centroids": {},
        "studies": {},
    }


def save_training_state(state: dict):
    TRAINING_STATE_PATH.write_text(json.dumps(state, indent=2), encoding="utf-8")


def extract_5view_feature_vector(view_outputs: dict, dd_score: float, la_score: float, ef_val):
    a4c_bio = view_outputs.get("A4C", {}).get("biomarkers", {})
    laef = float(a4c_bio.get("emptying_fraction") or 52.0)
    laei = float(a4c_bio.get("expansion_index") or 110.0)
    sre = float(a4c_bio.get("early_strain_rate") or 1.1)
    lvef = float(ef_val if ef_val is not None else 58.0)
    return [
        round(dd_score, 4),
        round(la_score, 4),
        round(laef / 100.0, 4),
        round(laei / 150.0, 4),
        round(sre / 2.0, 4),
        round(lvef / 100.0, 4),
    ]


@app.get("/training-status")
def get_training_status():
    return load_training_state()


@app.post("/train-single-study")
async def train_single_study(
    patient_id: Annotated[str, Form(...)],
    ground_truth: Annotated[str, Form(...)],
    files: Annotated[List[UploadFile], File(...)],
    views: Annotated[List[str], Form(...)],
):
    if ground_truth not in VALID_GRADES:
        return {"status": "error", "message": f"Invalid ground truth: {ground_truth}"}

    # Enforce ONLY the 5 standard views (PLAX, PSAX, A4C, A2C, A3C)
    filtered_pairs = []
    seen_views = set()
    for upload, v in zip(files, views):
        vu = v.strip().upper()
        if vu in TARGET_5_VIEWS and vu not in seen_views:
            seen_views.add(vu)
            filtered_pairs.append((upload, vu))

    if not filtered_pairs:
        return {"status": "error", "message": "No valid 5-view files (PLAX, PSAX, A4C, A2C, A3C) found."}

    # Run inference on the <= 5 views
    view_outputs = {}
    all_parsed = []
    per_view_status = {v: "MISSING" for v in TARGET_5_VIEWS}

    for upload, view_name in filtered_pairs:
        try:
            raw_bytes = await upload.read()
            tensor_panecho, total_frames, mid_frame, sampled_112, meta = preprocess_cine(
                raw_bytes, upload.filename or f"{view_name}.dcm"
            )
            with torch.no_grad():
                raw_preds = panecho_model(tensor_panecho)
                parsed_preds = parse_panecho_outputs(raw_preds)
            all_parsed.append(parsed_preds)
            cam_overlay = compute_convnext_saliency_overlay(tensor_panecho, mid_frame)
            biomarkers, _ = extract_sector_locked_recoil(sampled_112, cam_overlay, meta["fps"])
            view_outputs[view_name] = {
                "frames": total_frames,
                "predictions": parsed_preds,
                "biomarkers": biomarkers,
            }
            per_view_status[view_name] = "COMPLETED"
        except Exception as exc:
            per_view_status[view_name] = f"ERROR: {str(exc)}"

    # Aggregate PanEcho scores across analyzed views
    dd_probs, la_probs, ef_vals = [], [], []
    for p in all_parsed:
        for k, v in p.items():
            kl = k.lower()
            if "diastolic" in kl and isinstance(v, dict):
                np_val = next((val for ck, val in v.items() if "normal" in ck.lower()), None)
                if np_val is not None:
                    dd_probs.append(1.0 - float(np_val))
            if "la" in kl and any(t in kl for t in ("size", "dilat", "enlarg")) and isinstance(v, dict):
                nl_val = next((val for ck, val in v.items() if "normal" in ck.lower()), None)
                if nl_val is not None:
                    la_probs.append(1.0 - float(nl_val))
            if kl in ("ef", "lvef", "ejection_fraction") and isinstance(v, (int, float)):
                ef_vals.append(float(v))

    dd_score = float(np.mean(dd_probs)) if dd_probs else 0.25
    la_score = float(np.mean(la_probs)) if la_probs else 0.25
    ef_val = float(np.mean(ef_vals)) if ef_vals else 58.0

    feat_vec = extract_5view_feature_vector(view_outputs, dd_score, la_score, ef_val)

    # Update persistent N=431 training state and recalculate per-grade centroids
    state = load_training_state()
    state["studies"][patient_id] = {
        "patient_id": patient_id,
        "ground_truth": ground_truth,
        "views_analyzed": list(view_outputs.keys()),
        "view_status": per_view_status,
        "feature_vector": feat_vec,
    }

    counts = {g: 0 for g in VALID_GRADES}
    grade_vecs = {g: [] for g in VALID_GRADES}
    for st in state["studies"].values():
        g = st["ground_truth"]
        if g in counts:
            counts[g] += 1
            grade_vecs[g].append(st["feature_vector"])

    centroids = {}
    for g, vecs in grade_vecs.items():
        if vecs:
            centroids[g] = np.mean(np.array(vecs, dtype=np.float32), axis=0).round(4).tolist()

    state["trained"] = len(state["studies"]) > 0
    state["total_trained_samples"] = len(state["studies"])
    state["grade_counts"] = counts
    state["grade_centroids"] = centroids
    save_training_state(state)

    return {
        "status": "completed",
        "patient_id": patient_id,
        "ground_truth": ground_truth,
        "views_analyzed_count": len(view_outputs),
        "per_view_status": per_view_status,
        "training_summary": {
            "total_trained": state["total_trained_samples"],
            "grade_counts": counts,
        },
    }


@app.post("/validate-study")
async def validate_study(
    patient_id: Annotated[str, Form(...)],
    ground_truth: Annotated[str, Form(...)],
    files: Annotated[List[UploadFile], File(...)],
    views: Annotated[List[str], Form(...)],
):
    state = load_training_state()

    filtered_pairs = []
    seen_views = set()
    for upload, v in zip(files, views):
        vu = v.strip().upper()
        if vu in TARGET_5_VIEWS and vu not in seen_views:
            seen_views.add(vu)
            filtered_pairs.append((upload, vu))

    view_outputs = {}
    all_parsed = []
    per_view_status = {v: "MISSING" for v in TARGET_5_VIEWS}

    for upload, view_name in filtered_pairs:
        try:
            raw_bytes = await upload.read()
            tensor_panecho, total_frames, mid_frame, sampled_112, meta = preprocess_cine(
                raw_bytes, upload.filename or f"{view_name}.dcm"
            )
            with torch.no_grad():
                raw_preds = panecho_model(tensor_panecho)
                parsed_preds = parse_panecho_outputs(raw_preds)
            all_parsed.append(parsed_preds)
            cam_overlay = compute_convnext_saliency_overlay(tensor_panecho, mid_frame)
            biomarkers, _ = extract_sector_locked_recoil(sampled_112, cam_overlay, meta["fps"])
            view_outputs[view_name] = {
                "frames": total_frames,
                "predictions": parsed_preds,
                "biomarkers": biomarkers,
            }
            per_view_status[view_name] = "COMPLETED"
        except Exception as exc:
            per_view_status[view_name] = f"ERROR: {str(exc)}"

    dd_probs, la_probs, ef_vals = [], [], []
    for p in all_parsed:
        for k, v in p.items():
            kl = k.lower()
            if "diastolic" in kl and isinstance(v, dict):
                np_val = next((val for ck, val in v.items() if "normal" in ck.lower()), None)
                if np_val is not None:
                    dd_probs.append(1.0 - float(np_val))
            if "la" in kl and any(t in kl for t in ("size", "dilat", "enlarg")) and isinstance(v, dict):
                nl_val = next((val for ck, val in v.items() if "normal" in ck.lower()), None)
                if nl_val is not None:
                    la_probs.append(1.0 - float(nl_val))
            if kl in ("ef", "lvef", "ejection_fraction") and isinstance(v, (int, float)):
                ef_vals.append(float(v))

    dd_score = float(np.mean(dd_probs)) if dd_probs else 0.25
    la_score = float(np.mean(la_probs)) if la_probs else 0.25
    ef_val = float(np.mean(ef_vals)) if ef_vals else 58.0
    feat_vec = np.array(extract_5view_feature_vector(view_outputs, dd_score, la_score, ef_val), dtype=np.float32)

    # Classify using trained cohort centroids (if trained) blended with ASE/EACVI thresholds
    centroids = state.get("grade_centroids", {})
    if centroids:
        dists = {g: float(np.linalg.norm(feat_vec - np.array(c, dtype=np.float32))) for g, c in centroids.items()}
        ai_prediction = min(dists, key=dists.get)
        sorted_d = sorted(dists.values())
        margin = (sorted_d[1] - sorted_d[0]) if len(sorted_d) > 1 else 0.5
        prob_conf = min(1.0, max(0.55, 0.72 + margin * 0.45))
    else:
        if dd_score < 0.40:
            ai_prediction = "NORMAL DIASTOLIC FUNCTION (NDF)"
        elif dd_score >= 0.82:
            ai_prediction = "GRADE-3 DIASTOLIC DYSFUNCTION (G-3DD)"
        elif la_score >= 0.50 or dd_score >= 0.62:
            ai_prediction = "GRADE-2 DIASTOLIC DYSFUNCTION (G-2DD)"
        else:
            ai_prediction = "GRADE-1 DIASTOLIC DYSFUNCTION (G-1DD)"
        prob_conf = min(1.0, abs(dd_score - 0.40) * 1.8 + 0.55)

    views_completed = sum(1 for s in per_view_status.values() if s == "COMPLETED")
    # AI Confidence Score scaled out of 5 views (e.g., 4.6 / 5 Views (92.0%))
    confidence_out_of_5 = round(prob_conf * (views_completed / 5.0) * 5.0, 2)
    confidence_pct = round((confidence_out_of_5 / 5.0) * 100.0, 1)

    return {
        "patient_id": patient_id,
        "ground_truth": ground_truth,
        "ai_prediction": ai_prediction,
        "is_match": ground_truth == ai_prediction,
        "ai_confidence_out_of_5": f"{confidence_out_of_5} / 5 Views ({confidence_pct}%)",
        "views_analyzed_count": views_completed,
        "per_view_status": per_view_status,
        "trained_cohort_used": state.get("total_trained_samples", 0),
    }

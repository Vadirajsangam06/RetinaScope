"""Sharper class-activation maps for RetinaScope. Display code only: no model weights,
thresholds or scores are changed. Used by app_v2.py and by the notebook figure cells."""
import numpy as np, torch, cv2


def cam_map(net, x, layer, method="layercam"):
    """Raw low-resolution map for the single DR logit.
    layer  : an nn.Module, e.g. net.features[5] (stride 16, 24x24 at 384 px)
    method : 'gradcam' (channel weights = mean gradient) or 'layercam' (per-pixel weights,
             sharper for small scattered lesions)."""
    store = {}

    def fwd(_m, _i, out):
        store["f"] = out
        out.register_hook(lambda g: store.__setitem__("g", g))

    h = layer.register_forward_hook(fwd)
    try:
        net.zero_grad()
        net(x)[0, 0].backward()
    finally:
        h.remove()
    f, g = store["f"].detach(), store["g"].detach()
    if method == "layercam":
        c = (torch.relu(g) * f).sum(1)[0]
        c = torch.relu(c)
    elif method == "gradcam":
        w = g.mean(dim=(2, 3), keepdim=True)
        c = torch.relu((w * f).sum(1))[0]
    else:
        raise ValueError("method must be 'gradcam' or 'layercam'")
    return c.numpy()


def postprocess(cam, mask, size=512):
    """Upsample smoothly, zero outside the fundus field, normalise per image to 0..1.
    Uses the 99.5th percentile so one hot pixel does not wash out the rest."""
    c = cv2.resize(np.asarray(cam, np.float32), (size, size), interpolation=cv2.INTER_CUBIC)
    c = np.clip(c, 0, None)
    c[~mask] = 0
    hi = np.percentile(c[mask], 99.5) if mask.any() else 0.0
    return np.clip(c / (hi + 1e-8), 0, 1)


def render(p512, c, mask, floor=0.40, contour_at=0.65):
    """Returns (heatmap_rgb, overlay_rgb). Overlay colours only the strongest regions
    (above `floor`) and outlines the top zone, so the retina stays readable."""
    heat = cv2.cvtColor(cv2.applyColorMap((c * 255).astype(np.uint8), cv2.COLORMAP_JET),
                        cv2.COLOR_BGR2RGB)
    heat[~mask] = 0
    a = (np.clip((c - floor) / (1 - floor), 0, 1) * 0.70)[..., None]
    over = (p512 * (1 - a) + heat * a).astype(np.uint8)
    cnt, _ = cv2.findContours((c >= contour_at).astype(np.uint8),
                              cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    cv2.drawContours(over, cnt, -1, (255, 255, 255), 1, cv2.LINE_AA)
    return heat, over


def explain_stats(c, mask, score, cutoff, zone=0.65):
    """Plain numbers + one sentence describing where the map is concentrated.
    Describes the model's sensitivity pattern only. It does not name lesions or diseases."""
    h, w = c.shape
    yy, xx = np.mgrid[0:h, 0:w]
    r = np.sqrt((xx - (w - 1) / 2) ** 2 + (yy - (h - 1) / 2) ** 2) / (0.48 * w)
    tot = float(c[mask].sum()) + 1e-8
    centre = float(c[mask & (r < 0.35)].sum()) / tot * 100
    outer = float(c[mask & (r >= 0.70)].sum()) / tot * 100
    mid = max(0.0, 100 - centre - outer)
    area = float(((c >= zone) & mask).sum()) / max(1, int(mask.sum())) * 100
    py, px = np.unravel_index(int(np.argmax(np.where(mask, c, 0))), c.shape)
    vert = "upper" if py < h * 0.4 else "lower" if py > h * 0.6 else "middle"
    horiz = "left" if px < w * 0.4 else "right" if px > w * 0.6 else "centre"
    where = "centre" if (vert == "middle" and horiz == "centre") else f"{vert} {horiz}".replace("middle ", "")
    spread = "tightly focused" if area < 5 else "spread over a few regions" if area < 15 else "widespread"
    ring = max([("centre", centre), ("mid-field", mid), ("outer field", outer)], key=lambda t: t[1])[0]
    side = "above" if score >= cutoff else "below"
    summary = (f"The score ({score:.3f}) is {side} the cutoff ({cutoff:.3f}). "
               f"The strongest response is {spread}, mostly in the {ring}, peaking in the {where} of the image.")
    return {"score": round(float(score), 4), "cutoff": round(float(cutoff), 4),
            "margin": round(float(score - cutoff), 4),
            "centre_pct": round(centre), "mid_pct": round(mid), "outer_pct": round(outer),
            "strong_area_pct": round(area, 1), "peak": where, "spread": spread, "summary": summary}

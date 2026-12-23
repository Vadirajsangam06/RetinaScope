import io, base64
import numpy as np, pandas as pd, torch, cv2
import torch.nn as nn
from pathlib import Path
from PIL import Image
from flask import Flask, request, jsonify, Response
from torchvision import transforms as T, models

ROOT = Path(r"C:\Projects\MiniProject")
DEV = "cpu"
SIZE = 384

yy, xx = np.mgrid[0:512, 0:512]
MASK = (((xx - 255.5)**2 + (yy - 255.5)**2 <= (0.48*512)**2)
        & (np.abs(yy - 255.5) <= 0.37*512))

def border(g):
    return np.concatenate([g[:3].ravel(), g[-3:].ravel(),
                           g[:, :3].ravel(), g[:, -3:].ravel()])

def remove_white_bg(img):
    g = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    if np.median(border(g)) <= 128:
        return img
    _, lab = cv2.connectedComponents((g >= 235).astype(np.uint8))
    edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    mk = np.isin(lab, edge[edge != 0]).astype(np.uint8)
    mk = cv2.dilate(mk, np.ones((5, 5), np.uint8))
    out = img.copy()
    out[mk > 0] = 0
    return out

def crop_box_v2(g):
    bg = float(np.median(border(g)))
    thr = max(4, int(0.08 * np.percentile(g, 99)))
    fg = ((g > thr) & (g < 235)) if bg > 128 else (g > thr)
    ys, xs = np.where(fg)
    if len(ys) < 0.05 * g.size:
        return None
    return ys.min(), ys.max() + 1, xs.min(), xs.max() + 1

def prep(img):
    img = remove_white_bg(img)
    h, w = img.shape[:2]
    s = 512 / max(h, w)
    small = cv2.resize(img, (int(w*s), int(h*s)), interpolation=cv2.INTER_AREA)
    box = crop_box_v2(cv2.cvtColor(small, cv2.COLOR_RGB2GRAY))
    if box:
        fy, fx = h / small.shape[0], w / small.shape[1]
        y0, y1, x0, x1 = box
        img = img[int(y0*fy):int(np.ceil(y1*fy)),
                  int(x0*fx):int(np.ceil(x1*fx))]
    h, w = img.shape[:2]
    side = max(h, w)
    sq = np.zeros((side, side, 3), np.uint8)
    sq[(side-h)//2:(side-h)//2+h, (side-w)//2:(side-w)//2+w] = img
    interp = cv2.INTER_AREA if side > 512 else cv2.INTER_LANCZOS4
    out = cv2.resize(sq, (512, 512), interpolation=interp)
    out[~MASK] = 0
    return out

tf = T.Compose([T.Resize((SIZE, SIZE)), T.ToTensor(),
                T.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225])])

THR = pd.read_csv(ROOT/"models_aug"/"thresholds.csv", index_col=0).iloc[:, 0]
NETS = {}
for n in ["D1", "D3", "D3ctrl"]:
    net = models.efficientnet_b0()
    net.classifier[1] = nn.Linear(net.classifier[1].in_features, 1)
    net.load_state_dict(torch.load(ROOT/"models_aug"/f"{n}.pt", map_location=DEV))
    NETS[n] = net.eval()
print("Models loaded")

def gradcam(net, x):
    store = {}
    def fwd(m, i, o):
        store["f"] = o
        o.register_hook(lambda g: store.__setitem__("g", g))
    h = net.features[-1].register_forward_hook(fwd)
    net.zero_grad()
    net(x)[0, 0].backward()
    h.remove()
    w = store["g"].mean(dim=(2, 3), keepdim=True)
    c = torch.relu((w * store["f"]).sum(1))[0].detach().numpy()
    c = cv2.resize(c, (512, 512))
    return (c - c.min()) / (c.max() - c.min() + 1e-8)

def b64(arr):
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, "JPEG", quality=90)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 25 * 1024 * 1024   # 25 MB upload limit

@app.errorhandler(413)
def too_big(e):
    return jsonify(error="File is too large (limit 25 MB)."), 413

@app.route("/predict", methods=["POST"])
def predict():
    try:
        model = request.form.get("model", "D3ctrl")
        if model not in NETS:
            return jsonify(error="Unknown model."), 400
        data = np.frombuffer(request.files["image"].read(), np.uint8)
        bgr = cv2.imdecode(data, cv2.IMREAD_COLOR)
        if bgr is None:
            return jsonify(error="Could not read this image file."), 400
        img = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        p512 = prep(img)
        x = tf(Image.fromarray(p512)).unsqueeze(0)
        net = NETS[model]
        with torch.no_grad():
            score = float(torch.sigmoid(net(x))[0, 0])
        cam = gradcam(net, x)
        heat = cv2.cvtColor(cv2.applyColorMap((cam*255).astype(np.uint8),
                            cv2.COLORMAP_JET), cv2.COLOR_BGR2RGB)
        over = (0.6*p512 + 0.4*heat).astype(np.uint8)
        thr = float(THR[model])
        return jsonify(score=round(score, 3), threshold=round(thr, 3),
                       flagged=score >= thr, input=b64(p512), cam=b64(over))
    except Exception as e:
        return jsonify(error=str(e)), 400

PAGE = r"""<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>RetinaScope | DR research demo</title>
<style>
:root{
  --bg:#070b17; --panel:rgba(18,26,48,.62); --line:rgba(140,170,255,.18);
  --text:#e8eefc; --muted:#9aa8c7; --accent:#5b8cff; --accent2:#22d3ee;
  --ok:#34d399; --bad:#fb7185; --warn:#fbbf24;
}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%}
body{background:radial-gradient(1200px 700px at 70% -10%,#16224a 0%,var(--bg) 60%);
  color:var(--text);font-family:Inter,"Segoe UI",system-ui,Arial,sans-serif;line-height:1.5}
#bg{position:fixed;inset:0;width:100%;height:100%;z-index:0;pointer-events:none}
.wrap{position:relative;z-index:1;max-width:1120px;margin:0 auto;padding:28px 20px 60px}
header{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:12px}
.logo{width:42px;height:42px;border-radius:12px;display:grid;place-items:center;
  background:linear-gradient(135deg,var(--accent),var(--accent2));
  box-shadow:0 8px 30px rgba(91,140,255,.45)}
.brand h1{font-size:20px;margin:0;letter-spacing:.3px}
.brand small{color:var(--muted);display:block;font-size:12px}
.pill{border:1px solid var(--line);background:var(--panel);backdrop-filter:blur(10px);
  padding:6px 12px;border-radius:999px;font-size:12px;color:var(--muted)}
.hero{margin:38px 0 22px}
.hero h2{font-size:clamp(26px,4.2vw,44px);line-height:1.1;margin:0 0 10px;
  background:linear-gradient(90deg,#fff,#a8c0ff 60%,var(--accent2));
  -webkit-background-clip:text;background-clip:text;color:transparent}
.hero p{margin:0;color:var(--muted);max-width:640px}
.notice{margin:18px 0;padding:12px 14px;border-radius:12px;font-size:13px;
  background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.35);color:#fde7a6}
.grid{display:grid;grid-template-columns:380px 1fr;gap:20px}
@media(max-width:880px){.grid{grid-template-columns:1fr}}
.card{background:var(--panel);border:1px solid var(--line);border-radius:18px;
  backdrop-filter:blur(14px);padding:20px;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.card h3{margin:0 0 14px;font-size:14px;text-transform:uppercase;letter-spacing:1.2px;color:var(--muted)}
.drop{border:2px dashed var(--line);border-radius:14px;padding:26px 14px;text-align:center;
  cursor:pointer;transition:.2s;display:block}
.drop:hover,.drop.over,.drop:focus-within{border-color:var(--accent);background:rgba(91,140,255,.08)}
.drop input{position:absolute;opacity:0;width:1px;height:1px}
.drop svg{opacity:.85}
.drop b{display:block;margin-top:6px}
.drop span{font-size:12px;color:var(--muted)}
#preview{display:none;width:100%;border-radius:12px;margin-top:14px;background:#000;max-height:260px;object-fit:contain}
label.l{display:block;font-size:12px;color:var(--muted);margin:18px 0 6px}
select{width:100%;padding:11px 12px;border-radius:10px;border:1px solid var(--line);
  background:#0d1530;color:var(--text);font-size:14px}
select:focus,button:focus-visible,.drop:focus-within{outline:2px solid var(--accent2);outline-offset:2px}
.hint{font-size:12px;color:var(--muted);margin-top:6px;min-height:34px}
button.go{margin-top:16px;width:100%;padding:13px;border:0;border-radius:12px;font-size:15px;
  font-weight:600;color:#fff;cursor:pointer;
  background:linear-gradient(135deg,var(--accent),#7c5cff);
  box-shadow:0 10px 30px rgba(91,140,255,.4);transition:transform .15s,opacity .15s}
button.go:hover:not(:disabled){transform:translateY(-1px)}
button.go:disabled{opacity:.5;cursor:not-allowed}
.empty{display:grid;place-items:center;text-align:center;min-height:320px;color:var(--muted)}
.spin{width:38px;height:38px;border-radius:50%;border:3px solid var(--line);
  border-top-color:var(--accent2);animation:sp 0.9s linear infinite;margin:0 auto 12px}
@keyframes sp{to{transform:rotate(360deg)}}
.verdict{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;
  padding:16px;border-radius:14px;border:1px solid var(--line)}
.verdict.pos{background:rgba(251,113,133,.1);border-color:rgba(251,113,133,.4)}
.verdict.neg{background:rgba(52,211,153,.1);border-color:rgba(52,211,153,.4)}
.badge{font-weight:700;font-size:18px}
.pos .badge{color:var(--bad)}.neg .badge{color:var(--ok)}
.score{font-size:34px;font-weight:700;font-variant-numeric:tabular-nums}
.meter{position:relative;height:12px;border-radius:99px;margin:22px 0 6px;
  background:linear-gradient(90deg,#34d399,#fbbf24 60%,#fb7185)}
.mark{position:absolute;top:-6px;width:3px;height:24px;background:#fff;border-radius:2px}
.mark.s{background:var(--accent2);box-shadow:0 0 0 3px rgba(34,211,238,.25)}
.legend{display:flex;justify-content:space-between;font-size:12px;color:var(--muted)}
.imgs{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:18px}
@media(max-width:700px){.imgs{grid-template-columns:1fr}}
figure{margin:0}
figure img{width:100%;aspect-ratio:1;object-fit:contain;background:#000;border-radius:12px;
  border:1px solid var(--line);transition:transform .25s}
figure img:hover{transform:scale(1.03)}
figcaption{font-size:12px;color:var(--muted);text-align:center;margin-top:6px}
.err{color:#fecdd3;background:rgba(251,113,133,.1);border:1px solid rgba(251,113,133,.4);
  padding:12px;border-radius:12px}
.note{font-size:12px;color:var(--muted);margin-top:16px}
footer{margin-top:28px;font-size:12px;color:var(--muted);text-align:center}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head>
<body>
<canvas id="bg" aria-hidden="true"></canvas>
<div class="wrap">
  <header>
    <div class="brand">
      <div class="logo" aria-hidden="true">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"
          stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>
      </div>
      <div><h1>RetinaScope</h1><small>Diabetic retinopathy research demo</small></div>
    </div>
    <span class="pill">Runs locally. Images never leave this computer.</span>
  </header>

  <section class="hero">
    <h2>Does the model get fooled by myopic eyes?</h2>
    <p>Upload a fundus photograph to see the model's score, its decision and a heatmap of where it looked.</p>
  </section>

  <div class="notice" role="note"><b>Research prototype. Not a medical device.</b>
    Not for diagnosis or clinical decisions. In our tests, models produced more false positives
    in myopia-associated eyes without DR.</div>

  <main class="grid">
    <section class="card" aria-labelledby="t1">
      <h3 id="t1">1. Input</h3>
      <label class="drop" id="drop">
        <input type="file" id="f" accept="image/png,image/jpeg">
        <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#9db6ff" stroke-width="1.8"
          stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4m0 0l-4 4m4-4l4 4"/><path d="M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3"/></svg>
        <b>Drop a fundus image or click to browse</b>
        <span>JPG or PNG, up to 25 MB</span>
      </label>
      <img id="preview" alt="Preview of the selected image">
      <label class="l" for="m">Model</label>
      <select id="m">
        <option value="D3ctrl">D3ctrl: APTOS + non-myopic ODIR</option>
        <option value="D3">D3: APTOS + myopic ODIR</option>
        <option value="D1">D1: APTOS only</option>
      </select>
      <div class="hint" id="hint"></div>
      <button class="go" id="go" disabled>Analyse image</button>
    </section>

    <section class="card" aria-labelledby="t2">
      <h3 id="t2">2. Result</h3>
      <div id="out" aria-live="polite">
        <div class="empty"><div>
          <svg width="54" height="54" viewBox="0 0 24 24" fill="none" stroke="#5b6b94" stroke-width="1.4"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/></svg>
          <p>Results will appear here.</p></div></div>
      </div>
    </section>
  </main>
  <footer>Student research project. Scores are not probabilities of disease. Heatmaps are illustrative only.</footer>
</div>

<script>
const HINTS={
  D3ctrl:"Trained on APTOS plus ODIR images from non-myopic eyes (control model).",
  D3:"Trained on APTOS plus ODIR images that include myopic eyes.",
  D1:"Trained on APTOS only. Gave the most false alarms in myopic eyes."};
const $=id=>document.getElementById(id);
const f=$('f'),go=$('go'),out=$('out'),prev=$('preview'),drop=$('drop');
function hint(){$('hint').textContent=HINTS[$('m').value]}
$('m').addEventListener('change',hint);hint();

function setFile(file){
  if(!file)return;
  if(!/^image\/(png|jpeg)$/.test(file.type)){out.innerHTML='<div class="err">Please choose a JPG or PNG image.</div>';return}
  if(file.size>25*1024*1024){out.innerHTML='<div class="err">File is larger than 25 MB.</div>';return}
  const dt=new DataTransfer();dt.items.add(file);f.files=dt.files;
  prev.src=URL.createObjectURL(file);prev.style.display='block';go.disabled=false;
}
f.addEventListener('change',()=>setFile(f.files[0]));
['dragenter','dragover'].forEach(e=>drop.addEventListener(e,ev=>{ev.preventDefault();drop.classList.add('over')}));
['dragleave','drop'].forEach(e=>drop.addEventListener(e,ev=>{ev.preventDefault();drop.classList.remove('over')}));
drop.addEventListener('drop',ev=>setFile(ev.dataTransfer.files[0]));

go.addEventListener('click',async()=>{
  const file=f.files[0];if(!file)return;
  go.disabled=true;
  out.innerHTML='<div class="empty"><div><div class="spin"></div><p>Analysing...</p></div></div>';
  const fd=new FormData();fd.append('image',file);fd.append('model',$('m').value);
  try{
    const r=await fetch('/predict',{method:'POST',body:fd});
    const d=await r.json();
    if(d.error){out.innerHTML='<div class="err">'+d.error.replace(/</g,'&lt;')+'</div>';return}
    const pct=Math.min(100,Math.max(0,d.score*100)),tp=Math.min(100,Math.max(0,d.threshold*100));
    out.innerHTML=`
      <div class="verdict ${d.flagged?'pos':'neg'}">
        <div><div class="badge">${d.flagged?'Flagged as possible DR':'Not flagged'}</div>
          <div style="font-size:12px;color:var(--muted)">Model ${$('m').value}</div></div>
        <div class="score">${d.score.toFixed(3)}</div>
      </div>
      <div class="meter" role="img" aria-label="Score ${d.score} against threshold ${d.threshold}">
        <div class="mark" style="left:calc(${tp}% - 1px)" title="Threshold"></div>
        <div class="mark s" style="left:calc(${pct}% - 1px)" title="Score"></div>
      </div>
      <div class="legend"><span>0</span><span>White = threshold ${d.threshold.toFixed(3)} &middot; Blue = score</span><span>1</span></div>
      <div class="imgs">
        <figure><img src="${prev.src}" alt="Uploaded image"><figcaption>Uploaded</figcaption></figure>
        <figure><img src="${d.input}" alt="Model input"><figcaption>Model input</figcaption></figure>
        <figure><img src="${d.cam}" alt="Grad-CAM heatmap"><figcaption>Grad-CAM (illustrative)</figcaption></figure>
      </div>
      <p class="note">A flag is not a diagnosis. Hazy, dark or myopic eyes may give false alarms.</p>`;
  }catch(e){out.innerHTML='<div class="err">Could not reach the server. Is it still running?</div>'}
  finally{go.disabled=false}
});

/* ---- 3D particle globe (no external libraries) ---- */
(function(){
  const c=$('bg'),x=c.getContext('2d');
  let W,H,dpr=Math.min(window.devicePixelRatio||1,2);
  const N=520,pts=[],G=Math.PI*(3-Math.sqrt(5));
  for(let i=0;i<N;i++){const y=1-2*(i+.5)/N,r=Math.sqrt(1-y*y),t=G*i;
    pts.push([Math.cos(t)*r,y,Math.sin(t)*r])}
  let mx=0,my=0,tx=0,ty=0,rot=0;
  const still=matchMedia('(prefers-reduced-motion: reduce)').matches;
  function size(){W=innerWidth;H=innerHeight;c.width=W*dpr;c.height=H*dpr;x.setTransform(dpr,0,0,dpr,0,0)}
  addEventListener('resize',size);size();
  addEventListener('mousemove',e=>{tx=(e.clientX/W-.5)*.8;ty=(e.clientY/H-.5)*.6});
  function draw(){
    mx+=(tx-mx)*.04;my+=(ty-my)*.04;if(!still)rot+=.0022;
    x.clearRect(0,0,W,H);
    const R=Math.min(W,H)*(W<700?.38:.34),cx=W*(W<880?.5:.76),cy=H*(W<880?.3:.36),F=3.2;
    const ca=Math.cos(rot+mx),sa=Math.sin(rot+mx),cb=Math.cos(my),sb=Math.sin(my);
    for(const p of pts){
      let X=p[0]*ca-p[2]*sa,Z=p[0]*sa+p[2]*ca,Y=p[1]*cb-Z*sb;Z=p[1]*sb+Z*cb;
      const s=F/(F+Z),px=cx+X*R*s,py=cy+Y*R*s,a=(Z+1)/2;
      x.beginPath();x.arc(px,py,(0.8+1.8*(1-a))*s,0,6.283);
      x.fillStyle='rgba('+(90+90*(1-a))+','+(160+60*(1-a))+',255,'+(0.15+0.75*(1-a))+')';x.fill();
    }
    x.beginPath();x.arc(cx,cy,R*.2,0,6.283);
    const g=x.createRadialGradient(cx,cy,0,cx,cy,R*.5);
    g.addColorStop(0,'rgba(34,211,238,.35)');g.addColorStop(1,'rgba(34,211,238,0)');
    x.fillStyle=g;x.arc(cx,cy,R*.5,0,6.283);x.fill();
    if(!still)requestAnimationFrame(draw);
  }
  draw();
})();
</script>
</body></html>"""

@app.route("/")
def home():
    return Response(PAGE, mimetype="text/html")

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000)
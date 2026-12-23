# Task: build the front end for RetinaScope (static files only)

RetinaScope is a college mini-project: machine learning research on whether diabetic retinopathy (DR) detectors wrongly flag myopia-associated eyes. The ML work is finished and frozen. Your job is ONLY the website front end.

## Hard rules
- Work only inside the `static/` folder: `index.html`, `style.css`, `app.js` (you may add small image or svg files there).
- Do NOT edit `app_v2.py`, any `.csv`, `.pt`, `.pkl`, `.npy` file, any notebook, or any folder outside `static/`.
- No retraining, no new models, no new datasets, no new Python packages, no backend changes.
- Plain HTML, CSS and JavaScript. No frameworks, no build step, no CDN links, no web fonts. It must work offline.
- Never hardcode a metric. Every number shown comes from the API. If the API fails, show a clear message instead of a number.
- When finished, list every file you created or changed.

## Backend API (already working, served by `python app_v2.py` at http://127.0.0.1:5000)
- `GET /api/info` -> `{models:[{id,label,description,threshold}], backbone, input_size, notice}`
- `POST /api/predict` (multipart: `image`, `model` = D1|D3|D3ctrl) -> `{model,label,description,score,threshold,flagged,predicted_class,input,heatmap,overlay}`; images are base64 JPEG data URLs. On failure -> `{error}` with HTTP 400 or 413.
- `POST /api/compare` (multipart: `image`) -> `{input, results:[same fields as predict, one per model]}`
- `GET /api/results` -> `{available, n_seeds, summary:[{model,target,rf_sens_mean,rf_sens_min,rf_sens_max,myopic_fpr_mean,myopic_fpr_min,myopic_fpr_max,normal_fpr_mean,normal_fpr_min,normal_fpr_max}], per_seed:[{seed,model,target,rf_sens,myopic_fpr,normal_fpr}], figures:[names], definition}`
- `GET /figures/<name>` serves the research figures listed in `figures`.
- `target` is the share of DR cases caught in IDRiD (0.85, 0.90, 0.95). Values are fractions from 0 to 1.

## Four sections (single page, top navigation, hash routing: #dashboard, #analysis, #compare, #results)
1. **Dashboard**: the research question ("Does myopia fool a DR detector?"), a short plain-language description of D1, D3 and D3ctrl from `/api/info`, backbone and input size, and the headline false-alarm numbers at the 90% target from `/api/results`.
2. **Image Analysis**: drag-and-drop or click upload (JPG/PNG, max 25 MB, client-side checks), model selector, Analyse button. Show: predicted class, model score, threshold, model configuration, and three panels: original upload, model input, Grad-CAM. Add an opacity slider that blends the heatmap over the model input (use the `heatmap` image stacked over `input` with CSS opacity).
3. **Model Comparison**: one upload, calls `/api/compare`, shows D1, D3 and D3ctrl as three equal columns with score versus threshold, flagged or not, and the overlay for each. Add a line that explains that different models can disagree on the same image.
4. **Research Results**: from `/api/results`: a table (mean and min to max over seeds) for each target, grouped bar charts of myopic and normal false-alarm rate drawn as inline SVG with min-max whiskers and per-seed dots, a target selector (85, 90, 95), and the figures from `/figures/...` with captions. Show the `definition` text and the number of seeds.

## Design direction
- A restrained research-tool look, like a good university lab page or a clinical dashboard. NOT a template or landing-page look.
- Avoid: purple or blue-purple gradients, glassmorphism, glowing effects, 3D or particle backgrounds, emoji, oversized hero sections, decorative icons everywhere.
- Use: light neutral background, near-black text, one accent colour, thin borders, generous spacing, system font stack, real tables, consistent 8px spacing scale, clear type hierarchy.
- Colour must not be the only signal: flagged and not flagged also use text labels.
- Responsive from 360px wide. Keyboard accessible, visible focus rings, labelled controls, `aria-live` for results.
- Loading state (spinner or text), friendly error states, empty states. Disable the button while a request runs.
- A slim, always-visible notice: "Research prototype. Not a medical device. Not for diagnosis or clinical decisions." Also state that a score is not a probability and that heatmaps are illustrative only.
- Reduce motion if the user prefers it.

## Acceptance checks
1. With the server running, all four sections work, and navigation works on a phone-width window.
2. Uploading a non-image or a file above 25 MB shows a clear message.
3. Stopping the server and clicking Analyse shows a "could not reach the server" message, not a blank page.
4. No network requests to any other host.
5. At the 90% target the Dashboard shows the same myopic false-alarm numbers as the Research Results table.

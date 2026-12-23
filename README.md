# RetinaScope

Research project: do diabetic retinopathy (DR) models wrongly flag myopia-associated retinal images, and does adding myopia-related training images reduce this?

**Research prototype. Not a medical device.**

At 90% sensitivity set on IDRiD, mean of 5 seeds, myopia-associated DR-negative eyes wrongly flagged: D1 (APTOS only) 55.9%, D3 28.3%, D3ctrl 33.3%. These results are exploratory and not clinically validated.

## Project structure

- `notebooks/`: research notebooks
- `notebooks/retinascope_v2/`: web app, model explanation utilities, and static interface

## Run the web app

1. Install dependencies: `pip install -r requirements.txt`
2. Set `RETINASCOPE_ROOT` to the folder that holds `models_aug` and the results CSVs.
3. Run `python notebooks/retinascope_v2/app_v2.py`.
4. Open `http://127.0.0.1:5000`.

## Data and models

Datasets (APTOS, IDRiD, RFMiD, ODIR) are public and are not included. Trained weights are not included.

## Limitations

Exploratory; proxy myopia labels from dataset labels; cut-offs set on IDRiD; no clinical validation.

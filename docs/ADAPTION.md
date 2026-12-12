# Training the likely-cause model on Adaption

This is the Adaption track entry: the same task, the same held-out test set, two models side by side. The baseline is already measured. This page is the exact path to the second number.

What Adaption's documentation says (read on 12 December 2026 at docs.adaptionlabs.ai):

- It fine-tunes generative language models on prompt and completion pairs. There is no separate classification task, so the feature text goes in the prompt and the cause group in the completion.
- Instruction tuning needs at least 1,000 rows. It recommends 20,000 as a quality target. We have 5,443.
- A training run is called an AutoScientist experiment. Its own score is a win rate from head-to-head comparisons, which is not accuracy.
- The result is a LoRA adapter to download. The documentation describes no hosted inference for a trained model, so the adapter has to be run somewhere else to get predictions.

None of the steps below has been run by us yet: they need an Adaption account. Where we quote a call, it is as the documentation gives it. Check the current docs for exact signatures before running.

## What is already in the repo

| File | What it is |
|---|---|
| `backend/app/data/ncdc/adaption_train.jsonl` | 5,443 rows, one JSON object per line: `{"prompt": "...", "completion": "<cause group key>"}` |
| `backend/app/data/ncdc/adaption_test.jsonl` | 1,378 rows in the same form. Held out. Never upload this for training. |
| `backend/app/data/ncdc/label_map.json` | The cause group keys and their display names |
| `backend/app/data/ncdc/split.json` | How the split was made, with class counts |
| `backend/scripts/adaption_eval.py` | Scores predictions on the held-out rows and writes the file the History screen reads |

A prompt looks like this:

```
You are helping a district health officer in India. From the facts known before any lab result, name the most likely cause group of this outbreak. Answer with exactly one of: food_poisoning, toxic_exposure, encephalitis, viral_hepatitis, typhoid, scrub_typhus_lepto, mosquito_borne, rash_illness, diarrhoeal_waterborne, other_unknown_fever.

Facts: symptoms: fever, jaundice; setting: village; exposure: water source; ages: 5-14; month: August

Cause group:
```

The completion is one key, for example `viral_hepatitis`. Lab-result sentences and disease names were removed before the facts were extracted, so the model cannot read the diagnosis (see [DATA.md](DATA.md)).

## Step 1: sign in and get a key

1. Every teammate signs up through the hackathon referral link.
2. Open Settings, then API keys, and create a key.
3. Keep it in your shell only: `export ADAPTION_API_KEY=...`. Do not commit it.

## Step 2: upload the training file

In the product: create a dataset, upload `adaption_train.jsonl` by direct upload, choose to train on the rows as they are (the documentation calls this processing mode `raw`), and map the two columns: prompt to `prompt`, completion to `completion`.

With the Python SDK (`pip install adaption`, version 0.7.0 or newer for AutoScientist), the documentation's example is:

```python
from adaption import Adaption

client = Adaption()  # reads ADAPTION_API_KEY
# The documentation's upload example, with our file and column names:
# upload_file("adaption_train.jsonl", processing_mode="raw",
#             column_mapping={"prompt": "prompt", "completion": "completion"})
```

Over HTTP the base is `https://api.prod.adaptionlabs.ai/api/v1` with `Authorization: Bearer $ADAPTION_API_KEY`. `POST /datasets/upload/initiate` takes `name` and `file_format` and returns a pre-signed `upload_url` for an HTTP PUT, followed by the complete call.

Note the dataset id you get back.

## Step 3: start the training run

```python
experiment = client.autoscientist.create(dataset_id="<the dataset id>")
```

Only `dataset_id` is required. Optional fields in the documentation include `model`, `training_method` (`instruction` for our data), `max_iterations` and `target_win_rate`. The smallest base models listed are `Qwen/Qwen3.5-0.8B`, `meta-llama/Llama-3.2-3B-Instruct` and `google/gemma-3-4b-it`. A small one is enough: the answer is one short key.

Check progress with `GET /autoscientist/{id}`. Uses credits; check the plan before starting.

## Step 4: download the adapter

`GET /api/v1/autoscientist/{experiment_id}/download` streams a compressed tar archive with the LoRA checkpoint (`adapter_config.json`, `adapter_model.safetensors`, tokenizer files).

## Step 5: get predictions for the held-out rows

Run the adapter over the prompts in `adaption_test.jsonl`, in order, on any machine with a GPU (a free Colab notebook is enough for a small base model). A standard `transformers` plus `peft` loop:

```python
import json, torch
from transformers import AutoModelForCausalLM, AutoTokenizer
from peft import PeftModel

BASE = "Qwen/Qwen3.5-0.8B"          # the base model you trained on
ADAPTER = "path/to/unpacked/adapter"

tok = AutoTokenizer.from_pretrained(BASE)
model = PeftModel.from_pretrained(AutoModelForCausalLM.from_pretrained(BASE, torch_dtype="auto", device_map="auto"), ADAPTER)
model.eval()

with open("adaption_test.jsonl", encoding="utf-8") as src, open("predictions.jsonl", "w", encoding="utf-8") as out:
    for line in src:
        prompt = json.loads(line)["prompt"]
        ids = tok(prompt, return_tensors="pt").to(model.device)
        with torch.no_grad():
            gen = model.generate(**ids, max_new_tokens=8, do_sample=False)
        text = tok.decode(gen[0][ids["input_ids"].shape[1]:], skip_special_tokens=True)
        out.write(json.dumps({"prediction": text}) + "\n")
```

If the adapter was trained with a chat template, build the prompt with `tok.apply_chat_template` in the same way the training used. This loop has not been run by us.

## Step 6: score it and show both results

```bash
python backend/scripts/adaption_eval.py predictions.jsonl --model "Qwen3.5-0.8B, LoRA trained on Adaption"
```

This writes `backend/app/data/ncdc/adaption_metrics.json`. Commit it and redeploy. The History screen then shows the Adaption accuracy and macro-F1 beside the baseline, on the same 1,378 outbreaks, computed by the same code. Outputs that name no cause group are counted as wrong and reported.

## The number to beat

| Model | Accuracy | Macro-F1 | Test outbreaks |
|---|---|---|---|
| Baseline: TF-IDF plus logistic regression | 73.1% | 0.570 | 1,378 |
| Always guessing the commonest group | 29.1% | | 1,378 |
| Adaption | not trained yet | | 1,378 |

Report whatever comes out, even if it is lower than the baseline. A small language model trained on 5,443 short rows may well lose to a linear model on this task, and saying so is part of the entry.

## Serving it live

The running app uses the baseline for live suggestions (`CAUSE_MODEL_BACKEND=baseline`). Serving the adapter live would need a GPU host for the adapter, which a free web service does not have. For the hackathon the comparison on the held-out set is the entry; live serving of the Adaption model is not built.

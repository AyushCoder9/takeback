"""Can a small model tell, from its name alone, that a tool it has never seen is hard to undo?

Data: the public Reversibility Classes registry (Two Much Labs, CC BY 4.0), 536 tools on 20 servers.
Each server is held out in turn, so every prediction is about an app the model never saw.
A "miss" is the costly mistake: calling a hard-to-undo tool safe.

Run: uv run undoable.py path/to/reversibility-classes/registry
"""

import json
import re
import sys
from pathlib import Path

import numpy as np
import torch
import yaml
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from transformers import AutoModel, AutoTokenizer

ENCODER = "sentence-transformers/all-MiniLM-L6-v2"
SEEDS = (0, 1, 2)
DEVICE = "mps" if torch.backends.mps.is_available() else "cpu"
HARD = re.compile(r"delet|remov|destroy|drop|send|post|publish|merge|execut|run|trigger|refund|cancel|purge|reset|apply|creat|updat|write|add|navigate|click|fill|submit")


def load(folder: Path):
    rows = []
    for file in sorted(folder.glob("*.yaml")):
        data = yaml.safe_load(file.read_text())
        for tool in data["tools"]:
            words = re.sub(r"(?<=[a-z])(?=[A-Z])|[_\-/.]", " ", tool["name"]).lower()
            rows.append((data["server"]["id"], words, tool["class"] in ("R3", "R4")))
    servers, names, labels = zip(*rows)
    return np.array(servers), list(names), np.array(labels, dtype=int)


class Tuned(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.encoder = AutoModel.from_pretrained(ENCODER)
        self.head = torch.nn.Linear(self.encoder.config.hidden_size, 1)

    def forward(self, batch):
        hidden = self.encoder(**batch).last_hidden_state
        mask = batch["attention_mask"].unsqueeze(-1)
        return self.head((hidden * mask).sum(1) / mask.sum(1)).squeeze(-1)


def tune(tokenizer, train, labels, test, seed):
    torch.manual_seed(seed)
    model = Tuned().to(DEVICE)
    steps = torch.optim.AdamW(model.parameters(), lr=5e-5, weight_decay=0.01)
    weight = torch.tensor((1 - labels.mean()) / labels.mean(), device=DEVICE, dtype=torch.float32)
    lose = torch.nn.BCEWithLogitsLoss(pos_weight=weight)
    read = lambda texts: tokenizer(texts, padding=True, truncation=True, max_length=24, return_tensors="pt").to(DEVICE)
    for _ in range(6):
        for part in torch.randperm(len(train)).split(32):
            steps.zero_grad()
            lose(model(read([train[i] for i in part])), torch.tensor(labels[part.numpy()], device=DEVICE, dtype=torch.float32)).backward()
            steps.step()
    model.eval()
    with torch.no_grad():
        return torch.sigmoid(model(read(test))).cpu().numpy()


def score(truth, guess):
    return {
        "accuracy": round(float((truth == guess).mean()), 3),
        "missed_hard_tools": round(float((guess[truth == 1] == 0).mean()), 3),
        "false_alarms": round(float((guess[truth == 0] == 1).mean()), 3),
    }


def main():
    servers, names, labels = load(Path(sys.argv[1]))
    tokenizer = AutoTokenizer.from_pretrained(ENCODER)
    linear = np.zeros(len(names))
    tuned = np.zeros((len(SEEDS), len(names)))
    for server in np.unique(servers):
        inside, outside = np.where(servers != server)[0], np.where(servers == server)[0]
        train, test = [names[i] for i in inside], [names[i] for i in outside]
        words = TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 5), sublinear_tf=True)
        model = LogisticRegression(C=10, class_weight="balanced", max_iter=2000).fit(words.fit_transform(train), labels[inside])
        linear[outside] = model.predict_proba(words.transform(test))[:, 1]
        for i, seed in enumerate(SEEDS):
            tuned[i, outside] = tune(tokenizer, train, labels[inside], test, seed)
        print(f"{server}: {len(test)} tools", flush=True)

    results = {
        "tools": len(names),
        "hard_to_undo": int(labels.sum()),
        "always_ask": score(labels, np.ones(len(names), dtype=int)),
        "word_list": score(labels, np.array([int(bool(HARD.search(name))) for name in names])),
        "linear": score(labels, (linear > 0.5).astype(int)),
        "tuned_encoder_each_seed": [score(labels, (row > 0.5).astype(int)) for row in tuned],
        "tuned_encoder_average": score(labels, (tuned.mean(0) > 0.5).astype(int)),
        "tuned_encoder_careful": score(labels, (tuned.mean(0) > 0.1).astype(int)),
    }
    Path(__file__).with_name("results.json").write_text(json.dumps(results, indent=2) + "\n")
    print(json.dumps(results, indent=2))


main()

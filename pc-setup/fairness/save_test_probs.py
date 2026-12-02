"""Saves the new model's test-set answers so the combined recognition can be scored without the GPU."""
import numpy as np
import fairdata
from evaluate_fair import load_model
from train_fair import Images, predict

rows, _ = fairdata.load()
test = np.array([i for i, r in enumerate(rows) if r['split'] == 'test'])
np.savez(fairdata.CACHE / 'test_probs.npz', index=test, **predict(load_model(), Images(), test))
print(len(test))

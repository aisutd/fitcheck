"""Make half-precision copies of the IDM-VTON weights, one tensor at a time (low RAM).

Originals in ../model-weights are never changed. Output: weights-fp16/*.safetensors
"""
import collections
import json
import pickle
import struct
import sys
import zipfile
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
SRC = HERE.parent / 'model-weights' / 'IDM-VTON'
OUT = HERE / 'weights-fp16'
SOURCES = {
    'unet': 'unet/diffusion_pytorch_model.bin',
    'unet_encoder': 'unet_encoder/diffusion_pytorch_model.safetensors',
    'image_encoder': 'image_encoder/model.safetensors',
    'text_encoder': 'text_encoder/model.safetensors',
    'text_encoder_2': 'text_encoder_2/model.safetensors',
    'vae': 'vae/diffusion_pytorch_model.safetensors',
}
NP = {'F64': np.float64, 'F32': np.float32, 'F16': np.float16, 'I64': np.int64, 'I32': np.int32, 'U8': np.uint8, 'BOOL': np.bool_}
STORAGE = {'FloatStorage': 'F32', 'HalfStorage': 'F16', 'DoubleStorage': 'F64', 'LongStorage': 'I64', 'IntStorage': 'I32'}


def read_safetensors(path):
    with open(path, 'rb') as f:
        size = struct.unpack('<Q', f.read(8))[0]
        header = json.loads(f.read(size))
    base = 8 + size
    items = {k: (v['dtype'], tuple(v['shape']), v['data_offsets']) for k, v in header.items() if k != '__metadata__'}

    def load(name):
        dtype, _, (a, b) = items[name]
        with open(path, 'rb') as f:
            f.seek(base + a)
            return np.frombuffer(f.read(b - a), dtype=NP[dtype])
    return {k: (v[0], v[1]) for k, v in items.items()}, load


class _Storage:
    def __init__(self, name):
        self.dtype = STORAGE[name]


class _Reader(pickle.Unpickler):
    """Reads a tensor index only. Any other class or function is refused."""
    def find_class(self, module, name):
        if (module, name) == ('collections', 'OrderedDict'):
            return collections.OrderedDict
        if (module, name) == ('torch._utils', '_rebuild_tensor_v2'):
            return lambda storage, offset, shape, stride, *rest: (storage, offset, tuple(shape), tuple(stride))
        if module == 'torch' and name in STORAGE:
            return _Storage(name)
        raise pickle.UnpicklingError(f'Refused {module}.{name}')

    def persistent_load(self, pid):
        return pid[1].dtype, pid[2]          # dtype, storage key


def read_torch_zip(path):
    archive = zipfile.ZipFile(path)
    index = next(n for n in archive.namelist() if n.endswith('/data.pkl'))
    prefix = index[:-len('data.pkl')]
    with archive.open(index) as f:
        state = _Reader(f).load()

    def load(name):
        (dtype, key), offset, shape, stride = state[name]
        count = int(np.prod(shape)) if shape else 1
        expected, step = [], 1
        for n in reversed(shape):
            expected.insert(0, step)
            step *= n
        if any(n > 1 and a != b for n, a, b in zip(shape, stride, expected)):
            raise ValueError(f'{name}: not stored contiguously')
        with archive.open(prefix + 'data/' + key) as f:
            data = np.frombuffer(f.read(), dtype=NP[dtype])
        return data[offset:offset + count]
    return {k: (v[0][0], v[2]) for k, v in state.items()}, load


def convert(name, source):
    path, target = SRC / source, OUT / f'{name}.safetensors'
    if target.exists():
        print(name, 'already converted', flush=True)
        return
    items, load = read_torch_zip(path) if path.suffix == '.bin' else read_safetensors(path)
    header, position = {}, 0
    for key, (dtype, shape) in items.items():
        new = 'F16' if dtype in ('F16', 'F32', 'F64') else dtype
        size = int(np.prod(shape)) * np.dtype(NP[new]).itemsize
        header[key] = {'dtype': new, 'shape': list(shape), 'data_offsets': [position, position + size]}
        position += size
    raw = json.dumps(header).encode()
    raw += b' ' * (-len(raw) % 8)
    part, overflow = target.with_suffix('.part'), 0
    with open(part, 'wb') as out:
        out.write(struct.pack('<Q', len(raw)) + raw)
        for key in items:
            data = load(key)
            if header[key]['dtype'] == 'F16' and data.dtype != np.float16:
                with np.errstate(over='ignore'):
                    half = data.astype(np.float16)
                overflow += int(np.count_nonzero(~np.isfinite(half)))
                data = half
            out.write(data.tobytes())
    assert part.stat().st_size == 8 + len(raw) + position
    part.rename(target)
    print(f'{name}: {len(items)} tensors, {path.stat().st_size / 1e9:.2f} -> {target.stat().st_size / 1e9:.2f} GB, overflow {overflow}', flush=True)


if __name__ == '__main__':
    OUT.mkdir(exist_ok=True)
    for item in (sys.argv[1:] or SOURCES):
        convert(item, SOURCES[item])

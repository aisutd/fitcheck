"""IDM-VTON on a 12 GB GPU. Same steps and settings as ../standalone_inference.py.

The garment network and the try-on network do not fit on the GPU together, so the
garment network runs first for every step, its features are kept in a temporary file,
and then the try-on network is loaded. Weights go from SSD to GPU without sitting in RAM.
"""
import gc
import json
import os
import struct
import sys
import tempfile
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ANNA = HERE.parent
PROJECT = ANNA / 'IDM-VTON'
for folder in (PROJECT, ANNA / 'detectron2', ANNA / 'detectron2' / 'projects' / 'DensePose'):
    sys.path.insert(0, str(folder))
os.environ.setdefault('MPLBACKEND', 'Agg')
os.environ.setdefault('HF_HUB_OFFLINE', '1')
os.chdir(PROJECT)                                # the original code uses ./configs and ./ckpt

import numpy as np
import torch
from PIL import Image, ImageOps
from accelerate import init_empty_weights
from diffusers import AutoencoderKL, DDPMScheduler
from torchvision import transforms
from transformers import (AutoTokenizer, CLIPImageProcessor, CLIPTextConfig, CLIPTextModel,
                          CLIPTextModelWithProjection, CLIPVisionConfig, CLIPVisionModelWithProjection)
from src.tryon_pipeline import StableDiffusionXLInpaintPipeline
from src.unet_hacked_garmnet import UNet2DConditionModel as GarmentUNet
from src.unet_hacked_tryon import UNet2DConditionModel as TryonUNet

CKPT = PROJECT / 'ckpt'
FP16 = HERE / 'weights-fp16'
SPARE_GPU_BYTES = int(float(os.environ.get('TRYON_SPARE_GB', '3')) * 1e9)
GPU = torch.device('cuda:0')
TYPES = {'F16': torch.float16, 'I64': torch.int64}
AREAS = ('upper_body', 'lower_body', 'dresses')   # the three masks IDM-VTON's mask code knows


class Weights:
    """Loads one safetensors file straight to the GPU, and frees it again."""
    def __init__(self, name):
        self.path = FP16 / f'{name}.safetensors'
        with open(self.path, 'rb') as f:
            size = struct.unpack('<Q', f.read(8))[0]
            self.index = json.loads(f.read(size))
        self.base = 8 + size

    def load(self, model, prefix=''):
        expected = {n for n, _ in model.named_parameters()}
        missing = {n for n in expected if n.startswith(prefix)} - set(self.index)
        if missing:
            raise RuntimeError(f'{self.path.name} is missing {sorted(missing)[:5]}')
        unused = set(self.index) - expected - {'__metadata__'}
        with open(self.path, 'rb', buffering=0) as f:
            for name in sorted((n for n in expected if n.startswith(prefix)), key=lambda n: self.index[n]['data_offsets'][0]):
                info = self.index[name]
                start, end = info['data_offsets']
                data = bytearray(end - start)
                f.seek(self.base + start)
                view, done = memoryview(data), 0
                while done < len(data):
                    n = f.readinto(view[done:])
                    if not n:
                        raise EOFError(name)
                    done += n
                tensor = torch.frombuffer(data, dtype=TYPES[info['dtype']]).reshape(info['shape']).to(GPU)
                self._set(model, name, tensor)
        for module in model.modules():
            for key, value in module._buffers.items():
                if value is not None:
                    module._buffers[key] = value.to(GPU)
        return unused

    def free(self, model, keep=None):
        for name, p in list(model.named_parameters()):
            if p.device.type != 'meta' and not (keep and name.startswith(keep)):
                self._set(model, name, torch.empty_like(p, device='meta'))
        gc.collect()
        torch.cuda.empty_cache()

    @staticmethod
    def _set(model, name, tensor):
        path, _, leaf = name.rpartition('.')
        module = model.get_submodule(path) if path else model
        module._parameters[leaf] = torch.nn.Parameter(tensor, requires_grad=False)


class Pipeline(StableDiffusionXLInpaintPipeline):
    _execution_device = property(lambda self: GPU)


class Finished(Exception):
    """Stops the pipeline after the last step; its own latent output path is broken."""


class Features:
    """Stands in for the garment network: runs it for all steps once, then reads results back."""
    dtype = torch.float16

    def __init__(self, owner):
        self.owner, self.file = owner, None

    def reset(self):
        if self.file:
            self.file.close()                    # temporary file is deleted on close
        self.file, self.entries = None, {}

    def __call__(self, cloth, t, text, return_dict=False):
        if self.file is None:
            self._prepare(cloth, text)
        offsets = self.entries[int(t)]
        out = []
        for start, shape in offsets:
            if torch.is_tensor(start):           # already on the GPU
                out.append(start)
                continue
            count = int(np.prod(shape))
            self.file.seek(start)
            out.append(torch.frombuffer(bytearray(self.file.read(count * 2)), dtype=torch.float16).reshape(shape).to(GPU))
        return None, out

    def _prepare(self, cloth, text):
        o = self.owner
        clock = time.time()
        o.weights['image_encoder'].free(o.image_encoder)
        o.weights['vae'].free(o.vae)
        o.weights['unet'].free(o.unet)
        o.weights['unet_encoder'].load(o.garment)
        self.entries, on_gpu = {}, 0
        self.file = tempfile.TemporaryFile(prefix='fitcheck-tryon-')
        for step in o.pipe.scheduler.timesteps:
            _, features = o.garment(cloth, step, text, return_dict=False)
            saved = []
            for value in features:
                value = value.to(torch.float16)
                if on_gpu + value.nbytes <= SPARE_GPU_BYTES:
                    on_gpu += value.nbytes
                    saved.append((value.clone(), None))
                    continue
                saved.append((self.file.tell(), tuple(value.shape)))
                self.file.write(value.to(torch.float16).cpu().numpy().tobytes())
            self.entries[int(step)] = saved
        o.weights['unet_encoder'].free(o.garment)
        o.note(f'garment features ready, {on_gpu / 1e9:.1f} GB on GPU + {self.file.tell() / 1e9:.1f} GB on SSD', clock)
        clock = time.time()
        o.weights['unet'].load(o.unet)
        o.note('try-on network loaded', clock)


class LocalTryOn:
    def __init__(self):
        if not torch.cuda.is_available():
            raise RuntimeError('An NVIDIA GPU is required.')
        torch.backends.cuda.matmul.allow_tf32 = True
        torch.backends.cudnn.benchmark = True
        self.lock = threading.Lock()
        self.parsing = self.openpose = None
        self.weights = {n: Weights(n) for n in ('unet', 'unet_encoder', 'image_encoder', 'text_encoder', 'text_encoder_2', 'vae')}

        def blank(make):
            with init_empty_weights():
                model = make()
            # Parameters are placeholders here; only the data type is set.
            for name, p in list(model.named_parameters()):
                Weights._set(model, name, torch.empty(p.shape, dtype=torch.float16, device='meta'))
            return model.eval()

        self.unet = blank(lambda: TryonUNet.from_config(TryonUNet.load_config(str(CKPT / 'unet'))))
        self.garment = blank(lambda: GarmentUNet.from_config(GarmentUNet.load_config(str(CKPT / 'unet_encoder'))))
        self.vae = blank(lambda: AutoencoderKL.from_config(AutoencoderKL.load_config(str(CKPT / 'vae'))))
        self.image_encoder = blank(lambda: CLIPVisionModelWithProjection(CLIPVisionConfig.from_pretrained(str(CKPT / 'image_encoder'))))
        self.text_encoder = blank(lambda: CLIPTextModel(CLIPTextConfig.from_pretrained(str(CKPT / 'text_encoder'))))
        self.text_encoder_2 = blank(lambda: CLIPTextModelWithProjection(CLIPTextConfig.from_pretrained(str(CKPT / 'text_encoder_2'))))
        self.features = Features(self)
        self.pipe = Pipeline(
            vae=self.vae, text_encoder=self.text_encoder, text_encoder_2=self.text_encoder_2,
            tokenizer=AutoTokenizer.from_pretrained(str(CKPT / 'tokenizer'), use_fast=False),
            tokenizer_2=AutoTokenizer.from_pretrained(str(CKPT / 'tokenizer_2'), use_fast=False),
            unet=self.unet, unet_encoder=None,
            scheduler=DDPMScheduler.from_pretrained(str(CKPT / 'scheduler')),
            image_encoder=self.image_encoder, feature_extractor=CLIPImageProcessor())
        self.pipe.unet_encoder = self.features
        self.pipe.enable_vae_slicing()

    def note(self, text, since):
        torch.cuda.synchronize()
        print(f'[try-on] {text}: {time.time() - since:.1f}s, GPU peak {torch.cuda.max_memory_allocated() / 1e9:.1f} GB', flush=True)

    def release(self):
        self.features.reset()
        for name, model in (('unet', self.unet), ('unet_encoder', self.garment), ('image_encoder', self.image_encoder),
                            ('text_encoder', self.text_encoder), ('text_encoder_2', self.text_encoder_2), ('vae', self.vae)):
            self.weights[name].free(model)

    def body(self, human, area='upper_body'):
        """Clothing mask and body map, as in the original script.

        area is the part of the person that gets replaced: 'upper_body' (tops, jackets),
        'lower_body' (pants, skirts, shorts) or 'dresses' (dresses and jumpsuits, top to knee or below).
        """
        if area not in AREAS:
            raise ValueError(f'Unknown body area {area!r}.')
        from detectron2.data.detection_utils import _apply_exif_orientation, convert_PIL_to_numpy
        from gradio_demo import apply_net
        from gradio_demo.utils_mask import get_mask_location
        if self.openpose is None:
            from preprocess.humanparsing.run_parsing import Parsing
            from preprocess.openpose.run_openpose import OpenPose
            self.openpose, self.parsing = OpenPose(0), Parsing(0)
        small = human.resize((384, 512))
        detector = self.openpose.preprocessor.body_estimation.model
        detector.to(GPU)
        try:
            keypoints = self.openpose(small)
        except IndexError:
            raise ValueError('No person was found. Use a clear, front-facing photo.') from None
        finally:
            detector.to('cpu')
        parsed, _ = self.parsing(small)
        mask, _ = get_mask_location('hd', area, parsed, keypoints)
        args = apply_net.create_argument_parser().parse_args((
            'show', './configs/densepose_rcnn_R_50_FPN_s1x.yaml', './ckpt/densepose/model_final_162be9.pkl',
            'dp_segm', '-v', '--opts', 'MODEL.DEVICE', 'cuda'))
        pose = args.func(args, convert_PIL_to_numpy(_apply_exif_orientation(small), format='BGR'))
        gc.collect()
        torch.cuda.empty_cache()
        return mask.resize((768, 1024)), Image.fromarray(pose[:, :, ::-1]).resize((768, 1024))

    def __call__(self, person, garment, description, steps=30, seed=42, area='upper_body'):
        with self.lock:
            try:
                return self._run(person, garment, description, steps, seed, area)
            finally:
                self.release()

    @torch.inference_mode()
    def _run(self, person, garment, description, steps, seed, area):
        began = clock = time.time()
        torch.cuda.reset_peak_memory_stats()
        read = lambda value: ImageOps.exif_transpose(Image.open(value)).convert('RGB').resize((768, 1024))
        human, cloth = read(person), read(garment)
        mask, pose = self.body(human, area)
        print(f'[try-on] area: {area}', flush=True)
        self.note('body and mask', clock)

        clock = time.time()
        negative = 'monochrome, lowres, bad anatomy, worst quality, low quality'
        to_tensor = transforms.Compose([transforms.ToTensor(), transforms.Normalize([0.5], [0.5])])
        with torch.autocast('cuda', dtype=torch.float16):
            for n in ('text_encoder', 'text_encoder_2'):
                self.weights[n].load(getattr(self, n))
            embeds, neg_embeds, pooled, neg_pooled = self.pipe.encode_prompt(
                'model is wearing ' + description, num_images_per_prompt=1,
                do_classifier_free_guidance=True, negative_prompt=negative)
            cloth_embeds = self.pipe.encode_prompt(
                ['a photo of ' + description], num_images_per_prompt=1,
                do_classifier_free_guidance=False, negative_prompt=[negative])[0]
            for n in ('text_encoder', 'text_encoder_2'):
                self.weights[n].free(getattr(self, n))

            self.weights['vae'].load(self.vae)
            self.weights['image_encoder'].load(self.image_encoder)
            self.weights['unet'].load(self.unet, prefix='encoder_hid_proj.')
            self.note('inputs encoded', clock)

            half = lambda x: x.to(GPU, torch.float16)
            done = {}

            def last_step(_, index, __, values):
                if index == steps - 1:
                    done['latents'] = values['latents']
                    raise Finished
                return {}

            try:
              self.pipe(
                prompt_embeds=half(embeds), negative_prompt_embeds=half(neg_embeds),
                pooled_prompt_embeds=half(pooled), negative_pooled_prompt_embeds=half(neg_pooled),
                num_inference_steps=steps, generator=torch.Generator(GPU).manual_seed(seed), strength=1.0,
                pose_img=half(to_tensor(pose).unsqueeze(0)), text_embeds_cloth=half(cloth_embeds),
                cloth=half(to_tensor(cloth).unsqueeze(0)), mask_image=mask, image=human,
                height=1024, width=768, ip_adapter_image=cloth, guidance_scale=2.0, output_type='latent',
                callback_on_step_end=last_step, callback_on_step_end_tensor_inputs=['latents'])
            except Finished:
                pass
            latents = done['latents']
            self.note('image generated', clock)

            clock = time.time()
            self.features.reset()
            self.weights['unet'].free(self.unet)
            self.weights['vae'].load(self.vae)
            latents = latents.to(torch.float32)
            self.vae.to(torch.float32)
            with torch.autocast('cuda', enabled=False):
                image = self.vae.decode(latents / self.vae.config.scaling_factor, return_dict=False)[0]
            self.vae.to(torch.float16)
        if not torch.isfinite(image).all():
            raise RuntimeError('The model produced an invalid image.')
        result = self.pipe.image_processor.postprocess(image, output_type='pil')[0]
        self.note('decoded', clock)
        self.note('TOTAL', began)
        return result


if __name__ == '__main__':
    import argparse
    p = argparse.ArgumentParser()
    p.add_argument('--person', required=True); p.add_argument('--garment', required=True)
    p.add_argument('--description', default='a shirt'); p.add_argument('--output', required=True)
    p.add_argument('--steps', type=int, default=30); p.add_argument('--seed', type=int, default=42)
    p.add_argument('--area', default='upper_body', choices=AREAS)
    a = p.parse_args()
    LocalTryOn()(a.person, a.garment, a.description, a.steps, a.seed, a.area).save(a.output)
    print('saved', a.output)

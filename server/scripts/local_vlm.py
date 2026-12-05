"""
Persistent Local Qwen2.5-VL-3B-Instruct Multimodal Worker for LibTV H3 Studio.
Runs on RTX 4080 SUPER (CUDA BF16) with ZERO cloud API requirement, serving:
  - True Vision-Language Image Reverse-Prompting (object/character/pose/camera/lighting/audio recognition)
  - True Local Offline LLM for Skill semantic rewriting, Script breakdown, Prompt polish, and Creation Agent
  - On-demand VRAM unload (`{"cmd": "unload"}`) so MiniMax H3 / Kandinsky VSR always get full 16GB VRAM!
"""
import gc
import json
import os
import sys
import traceback

# Avoid broken optional torchaudio DLL in transformers.processing_utils
sys.modules["torchaudio"] = None
if os.environ.get("HF_HOME"):
    os.environ["HF_HOME"] = os.environ["HF_HOME"]

LOCAL_MODEL_DIR = os.environ.get("LOCAL_VLM_DIR", "").strip()
MODEL_ID = (
    LOCAL_MODEL_DIR
    if LOCAL_MODEL_DIR
    and os.path.exists(os.path.join(LOCAL_MODEL_DIR, "config.json"))
    and os.path.exists(os.path.join(LOCAL_MODEL_DIR, "model-00001-of-00002.safetensors"))
    and os.path.exists(os.path.join(LOCAL_MODEL_DIR, "model-00002-of-00002.safetensors"))
    else os.environ.get("LOCAL_VLM_MODEL", os.environ.get("QIYU_LOCAL_VLM_MODEL", "Qwen/Qwen2.5-VL-3B-Instruct"))
)

_model = None
_processor = None
_device = None


def is_cached():
    if (
        LOCAL_MODEL_DIR
        and os.path.exists(os.path.join(LOCAL_MODEL_DIR, "model-00001-of-00002.safetensors"))
        and os.path.exists(os.path.join(LOCAL_MODEL_DIR, "model-00002-of-00002.safetensors"))
    ):
        return True
    try:
        from huggingface_hub import try_to_load_from_cache
        res = try_to_load_from_cache(MODEL_ID, "config.json")
        return isinstance(res, str) and os.path.exists(res)
    except Exception:
        return False


def load_model():
    global _model, _processor, _device
    if _model is not None and _processor is not None:
        return
    import torch
    from transformers import AutoProcessor, Qwen2_5_VLForConditionalGeneration

    _device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.bfloat16 if _device == "cuda" else torch.float32
    _processor = AutoProcessor.from_pretrained(MODEL_ID, min_pixels=256 * 28 * 28, max_pixels=640 * 28 * 28)
    _model = Qwen2_5_VLForConditionalGeneration.from_pretrained(
        MODEL_ID,
        torch_dtype=dtype,
        low_cpu_mem_usage=True,
    )
    _model.to(_device)
    _model.eval()


def unload_model():
    global _model, _processor
    if _model is not None:
        try:
            _model.to("cpu")
        except Exception:
            pass
        del _model
        _model = None
    if _processor is not None:
        del _processor
        _processor = None
    gc.collect()
    try:
        import torch
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
            torch.cuda.ipc_collect()
    except Exception:
        pass


def run_vision(image_path: str, system_prompt: str, user_prompt: str, max_new_tokens: int = 320):
    import torch
    from PIL import Image

    load_model()
    img = Image.open(image_path).convert("RGB")
    img.thumbnail((896, 896))

    messages = [
        {"role": "system", "content": system_prompt},
        {
            "role": "user",
            "content": [
                {"type": "image", "image": img},
                {"type": "text", "text": user_prompt},
            ],
        },
    ]
    text = _processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    inputs = _processor(text=[text], images=[img], padding=True, return_tensors="pt").to(_device)
    with torch.inference_mode():
        gen_ids = _model.generate(
            **inputs,
            max_new_tokens=max_new_tokens,
            do_sample=True,
            temperature=0.45,
            top_p=0.9,
        )
    trimmed = gen_ids[:, inputs.input_ids.shape[1] :]
    out = _processor.batch_decode(trimmed, skip_special_tokens=True, clean_up_tokenization_spaces=False)[0].strip()
    del inputs, gen_ids
    if _device == "cuda":
        torch.cuda.empty_cache()
    return out


def run_text(system_prompt: str, user_prompt: str, max_new_tokens: int = 512):
    import torch

    load_model()
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]
    text = _processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    inputs = _processor(text=[text], padding=True, return_tensors="pt").to(_device)
    with torch.inference_mode():
        gen_ids = _model.generate(
            **inputs,
            max_new_tokens=max_new_tokens,
            do_sample=True,
            temperature=0.6,
            top_p=0.9,
        )
    trimmed = gen_ids[:, inputs.input_ids.shape[1] :]
    out = _processor.batch_decode(trimmed, skip_special_tokens=True, clean_up_tokenization_spaces=False)[0].strip()
    del inputs, gen_ids
    if _device == "cuda":
        torch.cuda.empty_cache()
    return out


def main():
    # Emit ready handshake
    sys.stdout.write(json.dumps({"event": "ready", "model": MODEL_ID, "cached": is_cached()}, ensure_ascii=False) + "\n")
    sys.stdout.flush()

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            cmd = req.get("cmd")
            if cmd == "status":
                resp = {"id": req_id, "ok": True, "loaded": _model is not None, "cached": is_cached(), "model": MODEL_ID}
            elif cmd == "unload":
                unload_model()
                resp = {"id": req_id, "ok": True, "loaded": False}
            elif cmd == "vision":
                out = run_vision(
                    req["imagePath"],
                    req.get("system", "You are a cinematic vision prompt analyst."),
                    req.get("prompt", "Describe this image in rich visual detail."),
                    int(req.get("maxTokens", 320)),
                )
                resp = {"id": req_id, "ok": True, "text": out, "model": MODEL_ID}
            elif cmd == "text":
                out = run_text(
                    req.get("system", "You are a helpful film director assistant."),
                    req.get("prompt", ""),
                    int(req.get("maxTokens", 512)),
                )
                resp = {"id": req_id, "ok": True, "text": out, "model": MODEL_ID}
            else:
                resp = {"id": req_id, "ok": False, "error": f"Unknown cmd: {cmd}"}
        except Exception as exc:
            resp = {"id": req_id, "ok": False, "error": f"{type(exc).__name__}: {exc}", "trace": traceback.format_exc()[-600:]}
        sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()

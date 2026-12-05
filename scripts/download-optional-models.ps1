#Requires -Version 5.1
<#
.SYNOPSIS
    Model Downloader for Qiyu Studio (MiniMax H3 Core + Optional Ecosystem Weights)
.EXAMPLE
    .\scripts\download-optional-models.ps1 -ModelsRoot "D:\ComfyUI\models" -Mirror hf-mirror -Target core
#>
param(
    [ValidateSet("hf-mirror", "huggingface")]
    [string]$Mirror = "hf-mirror",
    [string]$ModelsRoot = $(if ($env:COMFY_MODELS_ROOT) { $env:COMFY_MODELS_ROOT } else { ".\models" }),
    [ValidateSet("core", "optional", "all", "controlnet", "upscaler", "embeddings")]
    [string]$Target = "core"
)

$ErrorActionPreference = "Stop"
$hfBase = if ($Mirror -eq "hf-mirror") { "https://hf-mirror.com" } else { "https://huggingface.co" }

$catalog = @(
    @{
        group = "core"
        name  = "MiniMax H3 Ref2VA Pruned INT8 ConvRot (19.5 GB)"
        dest  = Join-Path $ModelsRoot "diffusion_models\MiniMax-H3\minimax_h3_ref2va_pruned_int8_convrot.safetensors"
        url   = "$hfBase/Comfy-Org/MiniMax-H3/resolve/main/diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors"
    },
    @{
        group = "core"
        name  = "MiniMax H3 FL2VA Pruned INT8 ConvRot (19.5 GB)"
        dest  = Join-Path $ModelsRoot "diffusion_models\MiniMax-H3\minimax_h3_fl2va_pruned_int8_convrot.safetensors"
        url   = "$hfBase/Comfy-Org/MiniMax-H3/resolve/main/diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors"
    },
    @{
        group = "core"
        name  = "Qwen3-VL 32B MiniMax H3 Text Encoder NVFP4 AWQ (14.6 GB)"
        dest  = Join-Path $ModelsRoot "text_encoders\MiniMax-H3\qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors"
        url   = "$hfBase/Comfy-Org/MiniMax-H3/resolve/main/text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors"
    },
    @{
        group = "core"
        name  = "MiniMax H3 Video VAE INT8 ConvRot (2.6 GB)"
        dest  = Join-Path $ModelsRoot "vae\MiniMax-H3\minimax_h3_video_vae_int8_convrot.safetensors"
        url   = "$hfBase/Comfy-Org/MiniMax-H3/resolve/main/vae/minimax_h3_video_vae_int8_convrot.safetensors"
    },
    @{
        group = "core"
        name  = "MiniMax H3 Audio VAE FP32 (577 MB)"
        dest  = Join-Path $ModelsRoot "vae\MiniMax-H3\minimax_h3_audio_vae_fp32.safetensors"
        url   = "$hfBase/Comfy-Org/MiniMax-H3/resolve/main/vae/minimax_h3_audio_vae_fp32.safetensors"
    },
    @{
        group = "upscaler"
        name  = "MiniMax H3 3D Latent Upscaler FP16 (690 MB)"
        dest  = Join-Path $ModelsRoot "latent_upscale_models\minimax_h3_latent_upscaler_3d_fp16.safetensors"
        url   = "$hfBase/Comfy-Org/MiniMax-H3/resolve/main/latent_upscale_models/minimax_h3_latent_upscaler_3d_fp16.safetensors"
    },
    @{
        group = "controlnet"
        name  = "MiniMax-H3-Fun-ControlNet-Union-2.0"
        dest  = Join-Path $ModelsRoot "model_patches\MiniMax-H3-Fun-Controlnet-Union-2.0_comfy.safetensors"
        url   = "$hfBase/alibaba-pai/MiniMax-H3-Fun-Controlnet-Union-2.0/resolve/main/diffusion_pytorch_model.safetensors"
    },
    @{
        group = "embeddings"
        name  = "MiniMax H3 Style Embedding — Art Is Explosion"
        dest  = Join-Path $ModelsRoot "embeddings\minimaxh3_art_is_explosion.safetensors"
        url   = "$hfBase/Comfy-Org/MiniMax-H3/resolve/main/embeddings/minimaxh3_art_is_explosion.safetensors"
    }
)

Write-Host "Qiyu Studio — MiniMax H3 Model Downloader (Mirror: $Mirror | Root: $ModelsRoot)" -ForegroundColor Cyan
foreach ($item in $catalog) {
    $match = ($Target -eq "all") -or
             ($Target -eq $item.group) -or
             ($Target -eq "optional" -and $item.group -ne "core")
    if (-not $match) { continue }
    $dir = Split-Path $item.dest -Parent
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    if (Test-Path $item.dest) {
        Write-Host "[SKIP] Already exists: $($item.dest)" -ForegroundColor Yellow
        continue
    }
    Write-Host "[DOWNLOAD] $($item.name)" -ForegroundColor Green
    Write-Host "  URL  : $($item.url)"
    Write-Host "  Dest : $($item.dest)"
    curl.exe -L --retry 3 --progress-bar -o $item.dest $item.url
}
Write-Host "Done." -ForegroundColor Cyan

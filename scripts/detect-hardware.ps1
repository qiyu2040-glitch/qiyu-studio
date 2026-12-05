#Requires -Version 5.1
<#
.SYNOPSIS
    Qiyu Studio — Local Hardware & ComfyUI Runtime Profiler
#>
param(
    [switch]$JsonOnly,
    [string]$ComfyDir = $env:COMFYUI_DIR
)

$ErrorActionPreference = 'SilentlyContinue'

$gpuCsv = nvidia-smi --query-gpu=name,memory.total,memory.free,driver_version,compute_cap --format=csv,noheader,nounits 2>$null
$gpuParts = if ($gpuCsv) { ($gpuCsv -split ',').ForEach({ $_.Trim() }) } else { @('Unknown', '0', '0', 'Unknown', '0.0') }
$vramTotalMB = [int]$gpuParts[1]
$vramFreeMB  = [int]$gpuParts[2]

$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$os  = Get-CimInstance Win32_OperatingSystem
$ramTotalGB = [math]::Round($os.TotalVisibleMemorySize / 1MB, 2)
$ramFreeGB  = [math]::Round($os.FreePhysicalMemory / 1MB, 2)

$profile = if ($vramTotalMB -ge 24000) {
    @{
        tier = "High-VRAM (24GB+)"
        recommendedDiffusion = "minimax_h3_fl2va_pruned_int8_convrot.safetensors"
        recommendedTextEncoder = "qwen3vl_32b_minimax_h3_int8_convrot.safetensors"
        recommendedResolution = "1344x768 (768p Native 20-step)"
        recommendedSteps = 20
        reserveVramGB = 1.0
        asyncOffload = 2
    }
} elseif ($vramTotalMB -ge 15000) {
    @{
        tier = "16GB VRAM + High RAM (e.g. RTX 4080 / 4080 SUPER / 5080)"
        recommendedDiffusion = "minimax_h3_fl2va_pruned_int8_convrot.safetensors"
        recommendedRefModel = "minimax_h3_ref2va_pruned_int8_convrot.safetensors"
        recommendedImageModel = "minimax_h3_image_pruned_int8_convrot.safetensors"
        recommendedTextEncoder = "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors"
        recommendedVideoVae = "minimax_h3_video_vae_int8_convrot.safetensors"
        recommendedAudioVae = "minimax_h3_audio_vae_fp32.safetensors"
        recommendedTurboLora = "minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors"
        recommendedLatentUpscaler = "minimax_h3_latent_upscaler_3d_fp16.safetensors"
        recommendedResolution = "1344x768 (768P Native 20-step + BlockSparse sol-attn, 5s-8s)"
        previewResolution = "864x480 / 960x544 (Fast Draft)"
        recommendedSteps = 20
        reserveVramGB = 1.5
        asyncOffload = 2
        interShotVramFree = $true
    }
} else {
    @{
        tier = "Low-VRAM (<=12GB)"
        recommendedDiffusion = "minimax_h3_fl2va_pruned_int8_convrot.safetensors"
        recommendedTextEncoder = "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors"
        recommendedResolution = "864x480 / 960x544 + 2-Stage 3D Latent Refiner"
        recommendedSteps = 8
        reserveVramGB = 2.0
        asyncOffload = 4
        interShotVramFree = $true
    }
}

$detectedComfy = @()
if ($ComfyDir -and (Test-Path $ComfyDir)) {
    $verFile = Join-Path $ComfyDir "comfyui_version.py"
    $ver = if (Test-Path $verFile) { (Get-Content $verFile | Select-String '__version__').Line -replace '.*"([^"]+)".*', '$1' } else { "unknown" }
    $pyCand = Join-Path $ComfyDir "venv\Scripts\python.exe"
    $detectedComfy += @{
        name = "Configured COMFYUI_DIR"
        path = $ComfyDir
        version = $ver
        pythonExists = (Test-Path $pyCand)
        python = $pyCand
    }
}

$result = [ordered]@{
    timestamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    gpu = @{
        name = $gpuParts[0]
        vramTotalMB = $vramTotalMB
        vramFreeMB = $vramFreeMB
        driver = $gpuParts[3]
        computeCapability = $gpuParts[4]
    }
    cpu = @{
        name = $cpu.Name.Trim()
        cores = $cpu.NumberOfCores
        threads = $cpu.NumberOfLogicalProcessors
    }
    ram = @{
        totalGB = $ramTotalGB
        freeGB = $ramFreeGB
    }
    tools = @{
        node = (node -v 2>$null)
        ffmpeg = ((ffmpeg -version 2>$null | Select-Object -First 1) -replace '^ffmpeg version\s+(\S+).*', '$1')
        git = ((git --version 2>$null) -replace '^git version\s+', '')
    }
    comfyInstalls = $detectedComfy
    recommendedProfile = $profile
}

if ($JsonOnly) {
    $result | ConvertTo-Json -Depth 6
} else {
    Write-Host "=== Qiyu Studio Hardware Profile ===" -ForegroundColor Cyan
    Write-Host "GPU : $($result.gpu.name) ($($result.gpu.vramTotalMB) MiB total, $($result.gpu.vramFreeMB) MiB free, sm_$($result.gpu.computeCapability))"
    Write-Host "CPU : $($result.cpu.name) ($($result.cpu.cores)C/$($result.cpu.threads)T)"
    Write-Host "RAM : $($result.ram.totalGB) GB total ($($result.ram.freeGB) GB free)"
    Write-Host "Tier: $($profile.tier)" -ForegroundColor Green
    Write-Host "Recommended Model Stack:"
    Write-Host "  - Diffusion : $($profile.recommendedDiffusion)"
    Write-Host "  - TextEnc   : $($profile.recommendedTextEncoder)"
    Write-Host "  - Res/Steps : $($profile.recommendedResolution) @ $($profile.recommendedSteps) steps"
}

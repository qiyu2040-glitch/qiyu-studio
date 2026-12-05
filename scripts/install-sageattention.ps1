#Requires -Version 5.1
<#
.SYNOPSIS
    Install SageAttention + Triton-Windows into your ComfyUI Python venv for NVIDIA Ada/Blackwell GPUs
.EXAMPLE
    .\scripts\install-sageattention.ps1 -PythonExe "D:\ComfyUI\venv\Scripts\python.exe"
#>
param(
    [string]$PythonExe = $(if ($env:COMFYUI_PYTHON) { $env:COMFYUI_PYTHON } else { "python" })
)

$ErrorActionPreference = "Stop"
Write-Host "Checking PyTorch & CUDA environment in $PythonExe ..." -ForegroundColor Cyan
& $PythonExe -c "import torch; print('PyTorch:', torch.__version__, 'CUDA:', torch.version.cuda, 'Arch:', torch.cuda.get_device_capability())"

Write-Host "Installing triton-windows & sageattention ..." -ForegroundColor Green
& $PythonExe -m pip install --upgrade pip wheel
& $PythonExe -m pip install triton-windows
& $PythonExe -m pip install sageattention --no-build-isolation

Write-Host "Verifying SageAttention import ..." -ForegroundColor Cyan
& $PythonExe -c "import triton, sageattention; print('SUCCESS: triton', triton.__version__, '| sageattention installed!')"
Write-Host "Tip: Launch ComfyUI with --use-sage-attention to activate fast FP8/INT8 attention kernels." -ForegroundColor Yellow

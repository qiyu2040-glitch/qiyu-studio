# Qiyu Studio · 本地 ComfyUI + MiniMax H3 无限画布长视频工作台

一套面向创作者的**暗黑极简无限画布 AI 视频与分镜创作工作台**，通过本地 HTTP / WebSocket 原生直连 **ComfyUI (v0.45.0+)**，完整释放 **MiniMax H3（音画同步 24fps + 32kHz 立体声）**、**MOSS-Image**、**3D Latent Upscaler**、**RelayVSR / SeedVR2 / Kandinsky SR** 等本地模型的全部能力。

---

## 核心功能一览

- **无限画布节点式创作**：支持文本、脚本生成器、图片、视频、3D 导演台、剪辑器、音频、Skill 技能、LoRA 权重 9 类可自由连线的专业节点。
- **MiniMax H3 全模态深度适配**：
  - **多图参考 Ref2VA (`<Picture 1..N>`)**：自动绑定多角色参考图，`ref_image_size="max"`（2048px 短边）保留五官与服化细节。
  - **原生 768P (1344×768) 20 步电影满血档**：`res_multistep + beta` 参考调度器 + `BlockSparseAttention (sol-attn)` 稀疏加速 + `CRF 17` 高码率直出；480P/544P 档位自动启用 **MiniMax H3 3D Latent Upscaler + 带参考图二阶段重绘至 768P**。
  - **文生视频 / 图生视频 / 首尾帧接续 (FLF2V) / Fun ControlNet Union 2.0** 一站式切换。
  - **原生 32kHz 立体声音轨**：单次前向同步生成视频与立体声拟音/配乐，支持画布内提取、裁剪与配音合成。
- **真正生效的节点级 LoRA & Skill 系统**：
  - **LoRA 节点**：支持单/多 LoRA 串联、独立强度滑块、触发词自动注入、直接拖入 `.safetensors` 文件。
  - **Skill 技能节点**：支持 `.md / .txt / .json` 技能文件热加载，内置 MiniMax H3 官方三段式正向提示词编排与防否定词反噬护栏。
- **长视频脚本生成器（支持 Word / Excel / PDF 导入导出）**：一键拆解多镜头分镜并批量生成已连线的画布流水线。
- **3D 导演台 & 多轨剪辑器**：内置 Three.js 交互式机位与骨骼摆姿参考、时间线多轨合成与 MP4 导出。
- **自定义工作流 & 云端算力直连**：
  - **左侧「工作流」工作区**：直接拖入普通 ComfyUI 画布 `.json` 或 API `.json`（自动转 API、智能映射提示词/首尾帧/种子/分辨率），内置缺失插件一键安装与缺失权重自动归位/直链下载，展开节点模型下拉框即可一键切换。
  - **左侧「云端算力」工作区**：支持本地 ComfyUI 与 **仙宫云 / AutoDL / RunPod** 等任意远程 ComfyUI 一键切换，无高配本地显卡也可流畅使用。
- **本地多模态视觉反推 + 创作 Agent**：支持对接任意 OpenAI 兼容 API、本地 Ollama 或本地 `Qwen2.5-VL-3B-Instruct`（渲染前自动彻底释放显存，绝不与 ComfyUI 抢 VRAM）。

---

## 环境要求（按 MiniMax H3 ComfyUI 量化版标准）

> 如果你使用 **云端算力**（在左侧「云端算力」连接仙宫云 / AutoDL / RunPod 等远程 ComfyUI），本地电脑**无需独立显卡**，只需安装 Node.js 18+ 即可运行画布工作台。

| 项目 | 最低 / 推荐配置（本地运行 MiniMax H3） |
| --- | --- |
| **显卡 (GPU)** | • **推荐**：**24GB+ VRAM**（原生分辨率流畅出片）<br>• **可用**：**12GB–16GB VRAM**（配合 ComfyUI 动态显存管理 / CPU Offload 运行量化版）<br>• **极限低显存**：**8GB VRAM** 需配合强 Offload 与低分辨率 / 蒸馏加速 LoRA（生成耗时较长）<br>• *(注：未量化全精度 BF16 权重超 120GB，仅适用于 80GB+ 服务器卡或多卡环境)* |
| **系统内存 (RAM)** | **32GB 起步，推荐 64GB+**（本地运行量化版时，Qwen3-VL-32B 编码器与 Offload 权重依赖大内存缓冲） |
| **磁盘空间** | 预留 **45GB+ 可用空间**（MiniMax H3 核心剪枝量化套件约 42.5GB，不含额外 LoRA/超分模型） |
| **Node.js** | **Node.js 18+**（[nodejs.org](https://nodejs.org/)） |
| **ComfyUI** | **ComfyUI v0.45.0+**（需含原生 `MiniMaxH3ReferenceToVideo` / `BlockSparseAttention` / `MiniMaxH3LatentUpscaleWithModel` 节点；也支持导入其他自定义 ComfyUI 工作流） |
| **FFmpeg**（可选） | 加入系统 `PATH` 或在 `.env` 配置路径，用于视频裁切、抽帧、音轨提取与时间线导出 |

---

## 3 分钟快速开始

### 第 1 步：克隆仓库并安装依赖

```bash
git clone https://github.com/qiyu2040-glitch/qiyu-studio.git
cd qiyu-studio
```

- **Windows 一键安装**：直接双击根目录的 **`一键安装.cmd`**（自动生成 `.env`、安装前后端依赖并构建前端）。
- **命令行 / macOS / Linux**：
  ```bash
  cp .env.example .env
  npm run setup
  ```

### 第 2 步：准备 ComfyUI 与模型权重

本仓库**不包含任何大模型权重**。请将模型下载到你的 ComfyUI `models/` 目录（官方源：[Hugging Face: Comfy-Org/MiniMax-H3](https://huggingface.co/Comfy-Org/MiniMax-H3) 或国内镜像 [ModelScope](https://modelscope.cn/models/Comfy-Org/MiniMax-H3)）：

```text
ComfyUI/models/
├── diffusion_models/MiniMax-H3/
│   ├── minimax_h3_ref2va_pruned_int8_convrot.safetensors   # 核心必装：多图参考视频 (19.5 GB)
│   ├── minimax_h3_fl2va_pruned_int8_convrot.safetensors    # 核心必装：文生/首尾帧视频 (19.5 GB)
│   └── minimax_h3_image_pruned_int8_convrot.safetensors    # 可选：MiniMax H3 生图/编辑
├── text_encoders/MiniMax-H3/
│   └── qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors        # 核心必装：32B 文本视觉编码器 (14.6 GB)
├── vae/MiniMax-H3/
│   ├── minimax_h3_video_vae_int8_convrot.safetensors       # 核心必装：视频 VAE (2.6 GB)
│   └── minimax_h3_audio_vae_fp32.safetensors               # 核心必装：32kHz 音频 VAE (577 MB)
├── latent_upscale_models/
│   └── minimax_h3_latent_upscaler_3d_fp16.safetensors      # 推荐：二阶段 3D 潜空间重绘至 768P (690 MB)
└── loras/MiniMax-H3/                                       # 可选：4/8 步 Turbo 或 Pika Flex 6 步加速 LoRA
```

> **Windows 自动下载辅助脚本**：也可直接运行内置下载脚本（支持 `hf-mirror` 国内镜像）：
> ```powershell
> .\scripts\download-optional-models.ps1 -ModelsRoot "你的ComfyUI\models" -Mirror hf-mirror -Target core
> ```

### 第 3 步：配置 `.env`（可零配置直连）

- **最简零配置**：先照常启动你本机的 ComfyUI（默认端口 `8188 / 8189 / 8000 / 8190` 均可），Qiyu Studio 启动后会**自动探测并直连**，无需修改任何配置文件。
- **一键拉起 ComfyUI + 模型库扫描**：打开根目录 `.env`，填写你本地的 `COMFYUI_DIR` 与 `COMFY_MODELS_ROOT`（参考 [`.env.example`](./.env.example)）：
  ```env
  PORT=3090
  COMFYUI_URL=http://127.0.0.1:8189
  COMFYUI_DIR=D:\ComfyUI
  COMFY_MODELS_ROOT=D:\ComfyUI\models
  ```
  如果使用独立的共享模型库，也可复制 `config/extra_model_paths.example.yaml` 为 `config/extra_model_paths.yaml` 并修改 `base_path`。

### 第 4 步：启动工作台

- **Windows**：双击 **`启动工作台.cmd`**（或静默独立窗口 `Start-Studio-App.ps1`）；退出请双击 **`关闭工作台.cmd`**。
- **跨平台命令行**：
  ```bash
  npm start
  ```
- 浏览器访问 **`http://127.0.0.1:3090`** 即可开始创作！

---

## 高画质出片建议（MiniMax H3 最佳实践）

1. **分辨率与时长**：多角色打斗/人物剧情强烈推荐 **`768P (1344×768) · 5s–8s · 20步`**。`480P` 仅适合草稿测构图，超过 `10s–15s` 误差会累积导致人脸细节下降（长片建议用尾帧接续多段拼接）。
2. **提示词写法（重要）**：MiniMax H3 使用 `BasicGuider (CFG = 1.0)`，没有负面提示词分支，请**只写正面可见的画面与动作描述**，推荐使用官方三段式格式：
   ```text
   integrated_multimodal_description:
   [Shot 1] 35mm live-action cinema shot ... <Picture 1> and <Picture 2> ...
   [Shot 2] At 00:02.500, the camera cuts to a tight handheld medium close-up ...
   overall_soundscape: Crisp footsteps on stone, snapping fabric, natural courtyard ambience.
   non_diegetic_music: N/A
   ```

---

## 项目目录结构

```text
qiyu-studio/
├── server/                 # Express + WebSocket 后端服务、ComfyUI 图编译器、队列与 Skill 引擎
│   ├── src/
│   └── scripts/            # Word/Excel/PDF 剧本解析 & 本地 Qwen2.5-VL 辅助脚本
├── web/                    # React 18 + Vite + Tailwind + Three.js 无限画布前端
├── skills/                 # 内置正向提示词与镜头编排 Skill 模板 (.md)
├── workflows/              # 8 套可直接拖入原生 ComfyUI 的 MiniMax H3 标准 JSON 工作流
├── scripts/                # 硬件探测、模型下载、SageAttention 安装脚本
├── config/                 # extra_model_paths.example.yaml 共享模型库配置模板
├── .env.example            # 环境变量配置模板
├── 一键安装.cmd             # Windows 一键安装脚本
└── 启动工作台.cmd           # Windows 一键启动脚本
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。模型权重请遵循 MiniMax / Comfy-Org / MOSS 等上游模型各自的开源许可协议。

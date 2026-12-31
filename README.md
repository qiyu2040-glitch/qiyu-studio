# 弃淤画布（Qiyu Studio）

基于本地 ComfyUI 的无限画布工作台。可以在同一个项目里拆分剧本、组织角色和参考图、批量生成分镜，并把结果送入时间线。

**版本 3.0.0**　[下载 Windows x64 完整版](https://github.com/qiyu2040-glitch/qiyu-studio/releases/download/v3.0.0/Qiyu-Studio-v3.0.0-Win-x64-Full.zip) · [老用户升级工具](https://github.com/qiyu2040-glitch/qiyu-studio/releases/latest/download/Qiyu-Setup.zip) · [升级与备份](./docs/UPGRADE.md) · [开发说明](./DEV_NOTES.md) · [MIT 许可](./LICENSE)

[查看 3.0 完整更新公告](./docs/更新公告-3.0.md) · [只下载程序，不含图库和表情](https://github.com/qiyu2040-glitch/qiyu-studio/releases/download/v3.0.0/Qiyu-Studio-Windows.zip)

## Windows 用户从这里开始

- **全新安装**　下载上面的完整版，完整解压到可写的短路径，例如 `D:\Qiyu`，启动自己的 ComfyUI，双击「启动工作台.cmd」。浏览器默认访问 http://127.0.0.1:3090 。初次启动自动离线安装图片组件。
- **升级 1.x 或 2.0.x**　先保存并关闭旧版工作台后台。将升级工具单独解压，双击「安装或升级到指定目录.cmd」，选择原来有「启动工作台.cmd」的文件夹。不要直接合并覆盖两个安装包。工具需要联网访问 GitHub。
- **以后更新**　打开「系统设置 → 更新与修复」，可检查更新、一键升级、修复运行组件或补齐图库与表情。旧版备份留在本地，回退只切换程序。

完整版已含 Node.js、Windows 图片组件、FFmpeg、FFprobe、独立文档 Python、参考图库和表情包。工作台安装不会向 ComfyUI 的 Python 写入依赖。生成仍由自己的 ComfyUI、模型及对应节点完成。第三方工作流可能要另装插件，联网 AI 服务需自行配置。

## 开发者源码安装

GitHub 的 Code → Download ZIP 和 Source code 是源码。Windows 源码目录双击「一键安装.cmd」可联网切换到整合版。保留源码开发模式请安装 Node.js 22 或 24 及 npm，使用以下命令。

~~~sh
git clone https://github.com/qiyu2040-glitch/qiyu-studio.git
cd qiyu-studio
npm run setup
npm start
~~~

命令行方式只启动工作台。使用 Windows 启动器自动拉起 ComfyUI 时，可复制 `.env.example` 为 `.env` 并填写 `COMFYUI_DIR` 和 `COMFYUI_PYTHON`。已有 `.env` 请保留。引擎使用其他地址时填写 `COMFYUI_URL`。

## 3.0 更新列表

### 画布与节点操作

- 框选多个节点后，可以统一修改分辨率等参数，保留各自的提示词和参考图。
- 复制一组节点到其他画布时，保留组内连线。可按名称搜索节点并定位到画布上的对应位置。
- 改进拖动吸附、批量断线、分组折叠和撤销操作。
- 可以从现有节点创建上下游节点，套用已有参数，生成前检查参考图和输入项。
- 增加画布控制设置，支持通过 MCP 和命令行操作画布。

### 项目、素材与备份

- 扩展项目目录与多画布管理，改进画布创建、切换、自动保存和重新打开时的状态恢复。
- 支持项目备份、恢复和完整工程归档，可将项目与媒体文件一起迁移。
- 改进素材筛选、相似图查找、媒体管理和下载记录。

### 剧本、角色与连续镜头

- 增加故事板、镜头卡和导演辅助工具，支持拆分剧本、编辑镜头、关联角色和参考图。
- 分镜预演可调整单镜时长、对白和镜头顺序，检查连续性，选定镜头后同步到画布。
- 连续镜头可沿用上一镜的结尾作为上下文。多轨剪辑支持排列镜头、加入对白、调整音量并导出成片。

### 工作流、算力与商业 API

- 增加工作流中心和检查器，导入后可查看工作流依赖，检查节点、模型及预设是否就绪。
- 补充 Qwen Image 2512、Z-Image Turbo 和 Anima Base 图像工作流。
- 改进本地 ComfyUI 连接管理，支持本地和云端算力配置切换。任务执行期间增加切换保护，防止旧请求覆盖新连接状态。
- 改进连接失败后的恢复，以及工作流、模型和节点信息的读取。
- 可配置商业 API 和兼容的中转服务，在画布中提交图片、视频任务并接收结果。具体模型与参数取决于所接服务。

### 图片、视频超分与音频

- 支持用 Kandinsky ImageSR 和 VSR 处理图片及视频。通过滑动对比查看细节，视频可同步播放。
- 本次在配套 ComfyUI 环境中排查了 SeedVR2 节点加载与前后处理问题，验证了 3B INT8 图片放大流程。
- 解决测试环境中 torchaudio 与 CUDA 构建不匹配的问题，验证了原生音频读取、保存、重采样和频谱处理。安装画布不会改写你已有的 ComfyUI Python 环境。

### 任务队列与资源管理

- 细化排队和执行阶段的进度显示，改进批量任务、分段视频处理、取消与异常恢复。
- 增强输出文件校验，减少不完整的结果被当成成功任务的情况。
- 改进显存与模型缓存清理时机，清理前复查任务状态，减少对后续任务的干扰。

### 连接配置与版本更新

- 配置读取失败时保护原文件，写入时先保存临时文件再替换。切换引擎地址或认证方式后重新验证，避免不同地址误用原有认证信息。
- 工作台启动后在后台检查稳定版。有新版本时可查看说明、下载更新、稍后提醒或跳过当前版本。检查失败不影响正常启动。
- 保留 Windows 版的「更新与修复」、图库及表情补装和本地回退入口。

## 画布主要功能

- 首页与项目管理支持多画布、历史版本、自动保存及项目迁移。
- 画布支持组合拖动、提示词引用、缩放预览、参考图库、表情库和同景对照。
- 创作台提供剧本拆分、参数矩阵、跨镜头角色关联和版本比较。
- 可以调整工作流参数、检查缺失模型和插件，使用渲染队列、任务重试和结果预览。
- 启动器会检查图片处理组件、端口及运行目录。关闭时保留用户单独启动的 ComfyUI。

## 源码模式与可选服务

| 功能 | 需要准备的内容 |
| --- | --- |
| 本地生成 | ComfyUI、所选工作流的模型和插件。显存需求取决于模型、分辨率和时长 |
| 图片及视频处理 | 图片组件随 npm 安装。视频抽帧、音轨和导出需 FFmpeg 与 FFprobe，可放到 `ffmpeg/bin/` |
| 文档、图库 ZIP 与插件管理 | 可用的 Python 环境及对应模块，按具体功能配置 |
| 双语翻译 | 在创作 Agent 配置语言模型服务，或使用带对话模型的 Ollama、已加载的本地视觉模型。简短中文润色支持离线规则 |
| 参考图库 | 在「参考图库」导入 `Qiyu-Gallery-Pack.zip`。若本地已有完整版的 `assets/gallery`，可直接使用 |
| 表情词条 | 在系统设置导入 `Qiyu-Expr-Pack.zip` 或自建词条，也可将素材包放在 `assets/` |

源码包含预设样片与 15 份工作流，不含个人数据、模型权重、第三方素材包及 Windows 离线运行时。已有本地素材和配置可继续使用。

## 数据与隐私

默认服务只监听本机。使用外部模型、云端算力、在线配音等功能时，相应内容会发送到所选服务。不要将本地配置、项目数据库、日志、浏览器数据或导出的项目包提交到仓库。请只分享有权公开的素材和工作流。

## 模型目录示例

以下为部分 H3 工作流的示例，其他工作流请按实际节点要求安装。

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

## 项目目录结构

```text
qiyu-studio/
├── server/                 # Express + WebSocket 后端服务、ComfyUI 图编译器、队列与 Skill 引擎
│   ├── src/
│   └── scripts/            # Word/Excel/PDF 剧本解析 & 本地 Qwen2.5-VL 辅助脚本
├── web/                    # React 18 + Vite + Tailwind + Three.js 无限画布前端
├── skills/                 # 内置正向提示词与镜头编排 Skill 模板 (.md)
├── workflows/              # 12 份 ComfyUI 工作流 JSON 和构建脚本
├── scripts/                # 硬件探测、模型下载、SageAttention 安装脚本
├── config/                 # extra_model_paths.example.yaml 共享模型库配置模板
├── .env.example            # 环境变量配置模板
├── 一键安装.cmd             # Windows 一键安装脚本
└── 启动工作台.cmd           # Windows 一键启动脚本
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。模型权重请遵循 MiniMax / Comfy-Org / MOSS 等上游模型各自的开源许可协议。

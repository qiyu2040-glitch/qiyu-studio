# Qiyu Studio — Architecture & Engineering Invariants (`DEV_NOTES.md`)

> 本文件供后续新对话迭代（v1.1 / v2.0+）与开源贡献者快速接手，记录已真机验证的架构约束与核心避坑铁律，避免新对话重复踩坑。

---

## 1. 工程结构与运行约定

- **前端 (`web/`)**：React 18 + Vite + Tailwind + Zustand + Three.js，构建产物输出到 `web/dist/`（由 Express 静态托管）。改动前端后必须运行 `npm --prefix web run build`。
- **后端 (`server/`)**：Node.js ES Module (`"type": "module"`) + Express + WebSocket (`/ws`)，默认监听 `http://127.0.0.1:3090`。
- **统一配置 (`server/src/config.js`)**：无第三方依赖自动读取根目录 `.env`（`.env` 在 `.gitignore` 中，绝不提交；公开模板为 `.env.example`）。**禁止**在源码中写死任何本机盘符路径或用户名路径。
- **ComfyUI 桥接 (`server/src/comfyBridge.js`)**：自动探测 `COMFYUI_URL` 及 `8189 / 8000 / 8188 / 8190`；本地拉起时需通过 `--output-directory` / `--input-directory` 隔离到 `/data/comfy_output` 与 `/data/comfy_input`，并重定向日志至 `/data/logs/comfyui_{out,err}.log`。
- **Git 忽略锚点 (`.gitignore`)**：必须写成 `/data/` 和 `/server/data/`（带前导斜杠），**严禁**写成无斜杠的 `data/`，否则会误伤 `web/src/data/presets.ts` 导致克隆后前端构建失败。

---

## 2. MiniMax H3 工作流核心铁律（16GB 显存实测验证）

核心编译逻辑位于 `server/src/workflowBuilder.js`：

1. **严禁对 `int8_convrot` 挂载 `ModelAttentionBackend("comfy kitchen attention")`**
   - ComfyUI Issue #15529 明确不支持该组合（白挂且无收益）。已彻底移除。
2. **保留 `BlockSparseAttention (sol-attn)` 稀疏加速**
   - 推荐参数：`selection: "sol-attn"`, `selection.tau: 1.3`, `start_percent: 0.15`, `end_percent: 1.0`, `min_tokens: 12288`, `extra_tokens: 256`, `sink_conditioning: "exact_kv_and_rows"`。
   - 实测在原生 `1344×768`（约 4.4 万 tokens）下可将单步耗时从 `~57s/it` 降至 `~12–18s/it`，同时保持参考图 `<Picture i>` 与音频行 100% 稠密精确。
3. **`MiniMaxH3ReferenceToVideo` 多图参考键名必须从 `0` 开始**
   - ComfyUI Autogrow 键名为 `ref_images.ref_image_0`、`ref_images.ref_image_1`…（音频为 `ref_audios.ref_audio_0`）。写错成 1-based 会导致 `<Picture 2>` 静默失效、画面只剩单角色。
   - 多角色画质档位务必设置 `ref_image_size: "max"`（保留 2048px 短边细节），避免多视图角色设定图被压成 0.4MP 糊掉。
4. **黄金画质基线（原生 768P 20 步）**
   - 画布：`1344×768`（`0.98MP`，宽高必须为 32 的倍数）；时长：`5s–8s`（帧数按 `17k + 5` 对齐，即 `124` / `192` 帧；`15s / 362` 帧踩在训练上限，误差累积易先崩人脸）。
   - 权重：`minimax_h3_ref2va_pruned_int8_convrot`（或 `fl2va`）+ `qwen3vl_32b_minimax_h3_nvfp4_awq` + `minimax_h3_video_vae_int8_convrot` + `minimax_h3_audio_vae_fp32`。
   - 采样：`res_multistep` + 20 步无加速 LoRA；**Ref2VA 多图参考优先使用 `beta` 调度器**（Comfy-Org 官方 `video_minimax_h3_r2v.json` 明确推荐优于 `simple`）；编码 `SaveVideo` 使用 `CRF 17`。
5. **二阶段高清重绘优于盲像素超分**
   - 不要把 `480P (0.41MP)` 糊脸视频直接送给盲像素超分（如 `RelayVSR 2×`）当默认满血档——盲超分看不到 `<Picture i>`，只会把糊脸锐化成崩脸。
   - 当用户从 `480P / 544P` 起步开启高清重绘时，走 **`MiniMaxH3LatentUpscaleWithModel`（优先 `minimax_h3_latent_upscaler_3d_fp16.safetensors` → `1344×768`）+ 二阶段 `SamplerCustomAdvanced`（`steps: 6, denoise: 0.35`, 独立种子 `seed + 10007`, 复用同一个带 `<Picture i>` 的 `BasicGuider`）**。
   - 独立 `RelayVSR 2×` 仅作为已清晰 768P 成片的后期 2K 放大选项保留。
6. **Pika H3 Flex 6 步快速预览约束（防灰屏）**
   - 仅加载在官方原版 `minimax_h3_{ref2va,fl2va}` 上（绝不叠在 Singularity v2 上），必须搭配 `KSamplerSelect("lcm")` + `ManualSigmas("1.0, 0.972973, 0.923077, 0.8, 0.571429, 0.333333, 0.0")`，且**不能**挂载 `MiniMaxH3SigmaShift`。
7. **LoRA 节点链路**
   - 画布连接的 LoRA 节点通过 `workflowBuilder.js` 的 `applyExtraLorasToGraph()` 真实串联为 ComfyUI `LoraLoaderModelOnly` 节点并注入触发词；注意避免将二次元/动漫风 LoRA（如 anime OP LoRA）混用于写实真人打斗。

---

## 3. 提示词与 Skill 引擎铁律（`CFG = 1.0` 防反噬）

核心逻辑位于 `server/src/skillManager.js`、`server/src/scriptEngine.js`、`skills/*.md`：

1. **MiniMax H3 `BasicGuider` 为 `CFG = 1.0`，无负面提示词分支**
   - 严禁在视频提示词、Skill 前后缀或自动绑定语中出现否定句或伪特效词（例如 `NO standing still`、`forbid hugging`、`extra limbs`、`anatomically impossible`、`micro hit-stop`、`motion blur streaks`、`shockwave dust burst`、`do NOT replace`），否则模型会直接把这些概念画进画面。
2. **统一使用官方三段式纯正向结构**：
   ```text
   integrated_multimodal_description:
   [Shot 1] <场景、光影、正面的 <Picture 1>/<Picture 2> 身份锚定与具体动作、明确运镜>
   [Shot 2] At 00:02.500, the camera cuts to <对比景别/机位与后续动作>
   overall_soundscape: <1–4 句具体环境底噪与材质碰撞拟音>
   non_diegetic_music: <配乐描述或 N/A>
   ```
3. **小模型改写护栏与透传规则**
   - 若用户已手写 `integrated_multimodal_description:`，Skill 编译器必须**原样无损透传**，禁止二次包壳。
   - 本地 3B 模型（如 `Qwen2.5-VL-3B`）改写后必须经过 `hasMetaEchoOrPoison()` 校验（拦截模板占位符复读、丢失 `<Picture i>`、捏造服装、泄露否定词）；触发拦截时自动降级到 `composeOfficialH3Prompt()` 确定性三段式合成器。
   - `isDeprecatedCachedSkill` 自动屏蔽旧画布 JSON 中残留的旧版脏 Skill 缓存文本。

---

## 4. 16GB 显存与服务稳定性约束

- **VLM 显存隔离 (`server/src/localVlmService.js` & `queueManager.js`)**：在任意 ComfyUI 渲染任务启动前，以及 Skill 改写结束后，必须执行 `localVlm.unload()` 彻底终止 Python 推理子进程释放全部 CUDA 上下文，防止与 MiniMax H3 争抢 16GB 显存导致 OOM。
- **超时自动中断 (`comfyBridge.js`)**：轮询超时必须向 ComfyUI `/interrupt` 发送中断，避免僵尸任务锁死队列。
- **ES Module `__dirname`**：`server/src/index.js` 中多处脚本路径依赖 `__dirname`，重构顶部导入时务必保留 `const __dirname = path.dirname(fileURLToPath(import.meta.url))`。

---

## 5. 后续版本升级 / 发版自检清单

每次准备发布新版本或推送 GitHub 前，按以下 4 步快速验收：
1. **构建检查**：`npm --prefix web run build` 零 TypeScript/Vite 报错。
2. **隐私扫描**：确认 `git status` 不含 `.env`、`/data/`、`/server/data/`、`config/extra_model_paths.yaml` 或任何本地盘符/API Key。
3. **空白环境验证**：确保无 `.env` 且无 `/server/data/` 时 `node server/src/index.js` 能正常初始化数据库、返回 `HTTP 200` 界面并编译出合法的 ComfyUI 工作流 JSON。
4. **Git 推送**：`git add -A && git commit -m "<type>: <summary>"` 后推送至 `origin main`（若使用本地代理，推送时附带 `-c http.proxy=... -c https.proxy=...`）。

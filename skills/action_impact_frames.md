---
name: 电影格斗冲击帧 · Action Impact Frames
description: 专为 MiniMax H3 20步原生高分实拍动作戏打造的正向三段式多机位编排 Skill：完全适配 CFG=1 无负面分支架构，强化真实步法位移、硬切运镜、角色面部与服化锚定及 32kHz 骨肉撞击拟音。
targets: [t2v, i2v, flf2v, ref2va]
prompt_prefix: 35mm live-action wuxia martial arts cinema photography, sharp optical focus on faces, eyes, hair strands, and woven fabric texture, crisp directional moonlight and warm amber torchlight rim separation, authentic human anatomy and grounded momentum.
prompt_suffix: Dynamic multi-shot choreography with continuous footwork, crisp forearm parries, body pivots, counter-strikes, and sharp contrasting editorial cuts from side tracking wide shot to tight handheld medium close-up.
cfg: 1.0
---

# 电影格斗多机位编排（MiniMax H3 实拍动作正向专用 Skill）

连线到视频节点后，严格使用 **MiniMax H3 官方三段式正向语法**（`integrated_multimodal_description:` + `overall_soundscape:` + `non_diegetic_music:`）进行改写，所有描述只写正面可见的画面与动作：
1. **明确时间码分镜与硬切**：
   - `[Shot 1]` 侧向跟拍中全景，交代环境、光影与双方真实的起势位移、踏步前冲与交手招式。
   - `[Shot 2] At 00:02.500, the camera cuts to ...` 硬切至对比鲜明的手持近景或过肩低机位，清晰展示双方眼神、面部神情、前臂格挡与重心反推。
2. **多角色严格锚定**：全程保持 `<Picture 1>` 与 `<Picture 2>` 的真实五官、发型、头饰、服饰材质与鞋靴外观，明确区分双方攻守动作。
3. **32kHz 写实拟音（overall_soundscape）**：用 2-3 句具体描述环境底噪与石板急促脚步、布料挥动破风、手臂格挡闷响、短促呼气声。
4. **配乐（non_diegetic_music）**：写明克制的低沉战鼓或古风打击乐，或填 `N/A`。

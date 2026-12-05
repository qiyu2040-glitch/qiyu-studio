---
name: 电影大师光影与镜头 Skill
description: 为文生图/图生图/图生视频注入 35mm 变形宽银幕电影质感、体积光层次、真实胶片颗粒与自然运镜呼吸感
targets: t2i, edit, t2v, i2v, flf2v, ref2va, script
prompt_prefix: Shot on 35mm anamorphic cinema lens, ARRI Alexa 65 color science,
prompt_suffix: volumetric natural lighting, subtle film grain, rich shadow depth, realistic skin and fabric micro-texture, natural camera breathing, zero plastic CGI look
negative_prompt: plastic skin, oversaturated, cheap 3D render, stiff motion, blurry face, text watermark
---
# 电影级视觉与镜头语言规则

当应用于 **文生图 / 图生图** 时：
- 强制使用自然主光 + 轮廓逆光 + 环境反射光的三层布光结构，避免平光死白。
- 强调景深过渡（浅景深前景虚化）、电影级青橙或胶片暖调色彩科学，保留真实皮肤毛孔与织物纹理。

当应用于 **文生视频 / 图生视频 / 首尾帧** 时：
- 动作节奏要遵循物理惯性与微表情自然过渡，严禁大幅度瞬移或机械僵硬动作。
- 运镜采用缓慢推轨（Slow Push-In）或手持微呼吸感，保留与画面氛围匹配的 32kHz 立体声环境音效。

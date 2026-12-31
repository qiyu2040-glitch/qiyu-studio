import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { STUDIO_CONFIG } from './config.js';

const execute = promisify(execFile);
async function execFileAsync(exe,args,options) {
  try { return await execute(exe,args,{windowsHide:true,...options}); }
  catch (e) {
    if (e.code === 'ENOENT') throw Error('找不到 ' + path.basename(exe) + '，请将 ffmpeg.exe 和 ffprobe.exe 放入工作台的 ffmpeg/bin 目录并重启。');
    throw e;
  }
}

const FFMPEG = STUDIO_CONFIG.ffmpegPath;
const FFPROBE = STUDIO_CONFIG.ffprobePath;

// Limit decoding and uploads to the final motion guide. Never touch the source file.
export async function h3ContextClip(filePath) {
  const {stdout,stderr}=await execFileAsync(FFMPEG,[
    '-v','error','-nostdin','-progress','pipe:2','-sseof','-1.6','-i',filePath,
    '-map','0:v:0','-an','-vf',
    'fps=24,scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,reverse,trim=end_frame=22,reverse,setpts=N/(24*TB)',
    '-c:v','libx264','-crf','14','-preset','veryfast','-pix_fmt','yuv420p','-bf','0',
    '-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'
  ],{encoding:'buffer',timeout:45000,maxBuffer:24*1024*1024});
  if(!stdout?.length||!/^frame=22\s*$/m.test(stderr.toString()))
    throw Error('H3 续接需要上段至少 22 帧（24 fps），请检查上段视频或关闭续接');
  return stdout;
}

export async function probeMedia(filePath) {
  const { stdout } = await execFileAsync(FFPROBE, [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ], { timeout: 15000 });
  const info = JSON.parse(stdout);
  const vStream = info.streams?.find((s) => s.codec_type === 'video');
  const aStream = info.streams?.find((s) => s.codec_type === 'audio');
  const rotated=Math.abs(vStream?.side_data_list?.find(s=>s.rotation)?.rotation||0)%180===90;
  return {
    displayWidth:rotated?vStream?.height:vStream?.width,
    displayHeight:rotated?vStream?.width:vStream?.height,
    averageFps:vStream?.avg_frame_rate || '0/0',
    duration: Number(info.format?.duration || 0),
    videoDuration: Number(vStream?.duration) || Number(info.format?.duration) || 0,
    sizeBytes: Number(info.format?.size || 0),
    width: vStream?.width || 0,
    height: vStream?.height || 0,
    fps: vStream?.r_frame_rate || '24/1',
    videoCodec: vStream?.codec_name || null,
    hasAudio: Boolean(aStream),
    audioSampleRate: Number(aStream?.sample_rate || 0),
    audioChannels: Number(aStream?.channels || 0),
    audioCodec: aStream?.codec_name || null,
  };
}

// Keep the last decoded frame even when timestamps are sparse or the audio runs longer.
async function writeFrame(file,out,time,last=false){
  for(const seek of [...new Set(last?[Math.max(0,time-.25),Math.max(0,time-3),0]:[time])]){
    await execFileAsync(FFMPEG,[
      '-v','error','-nostdin','-y','-ss',String(seek),'-i',file,'-map','0:v:0','-an',
      ...(last?['-fps_mode','passthrough','-update','1','-compression_level','1']:['-frames:v','1']),out,
    ],{timeout:60000,windowsHide:true});
    if(fs.existsSync(out)&&fs.statSync(out).size)return;
  }
  if(!last)return writeFrame(file,out,time,true);
  throw Error('视频没有可读取的画面');
}

export async function extractLastFrame(videoPath, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const outName = `lastframe_${uuidv4().slice(0, 8)}.png`;
  const outPath = path.join(outDir, outName);
  const meta = await probeMedia(videoPath);
  await writeFrame(videoPath,outPath,meta.videoDuration,true);
  return { filename: outName, fullPath: outPath };
}

export async function trimVideoClip(videoPath, outDir, { startSec = 0, endSec = 0 } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const meta = await probeMedia(videoPath);
  const s = Math.max(0, Number(startSec || 0));
  const e = Number(endSec) > s ? Math.min(meta.duration || Number(endSec), Number(endSec)) : meta.duration || s + 2;
  const dur = Math.max(0.3, e - s);
  const outName = `trim_${uuidv4().slice(0, 8)}.mp4`;
  const outPath = path.join(outDir, outName);
  const args = ['-y', '-ss', s.toFixed(3), '-i', videoPath, '-t', dur.toFixed(3), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'];
  if (meta.hasAudio) {
    args.push('-c:a', 'aac', '-ar', '32000', '-ac', '2', '-b:a', '192k');
  } else {
    args.push('-an');
  }
  args.push('-movflags', '+faststart', outPath);
  await execFileAsync(FFMPEG, args, { timeout: 90000 });
  const outMeta = await probeMedia(outPath);
  return { filename: outName, fullPath: outPath, meta: outMeta };
}

export async function cropVideoAspect(videoPath, outDir, aspect = '9:16', position = 'center') {
  fs.mkdirSync(outDir, { recursive: true });
  const meta = await probeMedia(videoPath);
  const ratios = { '9:16': 9 / 16, '16:9': 16 / 9, '1:1': 1, '21:9': 21 / 9 };
  const targetRatio = ratios[aspect] || 9 / 16;
  const srcW = meta.width || 1280;
  const srcH = meta.height || 720;
  const srcRatio = srcW / srcH;

  let cropW = srcW;
  let cropH = srcH;
  if (srcRatio > targetRatio) {
    cropW = Math.floor((srcH * targetRatio) / 2) * 2;
    cropH = Math.floor(srcH / 2) * 2;
  } else {
    cropW = Math.floor(srcW / 2) * 2;
    cropH = Math.floor((srcW / targetRatio) / 2) * 2;
  }
  const maxX = Math.max(0, srcW - cropW);
  const maxY = Math.max(0, srcH - cropH);
  const cropX = position === 'left' ? 0 : position === 'right' ? maxX : Math.floor(maxX / 2);
  const cropY = position === 'left' ? 0 : position === 'right' ? maxY : Math.floor(maxY / 2);

  const outName = `crop_${aspect.replace(':', 'x')}_${uuidv4().slice(0, 8)}.mp4`;
  const outPath = path.join(outDir, outName);
  const args = [
    '-y',
    '-i', videoPath,
    '-vf', `crop=${cropW}:${cropH}:${cropX}:${cropY},format=yuv420p`,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '18',
  ];
  if (meta.hasAudio) {
    args.push('-c:a', 'aac', '-ar', '32000', '-ac', '2', '-b:a', '192k');
  } else {
    args.push('-an');
  }
  args.push('-movflags', '+faststart', outPath);
  await execFileAsync(FFMPEG, args, { timeout: 90000 });
  const outMeta = await probeMedia(outPath);
  return { filename: outName, fullPath: outPath, meta: outMeta };
}

export async function extractKeyframesStrip(videoPath, outDir, count = 8) {
  fs.mkdirSync(outDir, { recursive: true });
  const meta = await probeMedia(videoPath);
  const duration = meta.videoDuration || meta.duration || 0;
  const n = Math.max(2, Math.min(16, Math.round(Number(count)) || 8));
  const frames = [];
  for (let i = 0; i < n; i++) {
    const ts = n === 1 ? 0 : (duration * i) / (n - 1);
    const seek = ts;
    const fname = `kf_${uuidv4().slice(0, 8)}.png`;
    const fpath = path.join(outDir, fname);
    await writeFrame(videoPath,fpath,seek,i===n-1);
    frames.push({
      index: i + 1,
      timeSec: Number(seek.toFixed(2)),
      filename: fname,
      url: `/media/${fname}`,
      fullPath: fpath,
    });
  }
  return { duration, width: meta.width, height: meta.height, frames };
}

export async function extractAudio32kHz(videoPath, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const outName = `audio32k_${uuidv4().slice(0, 8)}.wav`;
  const outPath = path.join(outDir, outName);
  await execFileAsync(FFMPEG, [
    '-y',
    '-i', videoPath,
    '-vn',
    '-acodec', 'pcm_s16le',
    '-ar', '32000',
    '-ac', '2',
    outPath,
  ], { timeout: 30000 });
  const peaks = await computeWaveformPeaks(outPath, 140);
  const meta = await probeMedia(outPath);
  return { filename: outName, fullPath: outPath, peaks, meta };
}

export async function trimAudioFile(audioPath, outDir, { startSec = 0, endSec = 0, volumeDb = 0 } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const outName = `audio_trim_${uuidv4().slice(0, 8)}.wav`;
  const outPath = path.join(outDir, outName);
  const args = ['-y', '-i', audioPath];
  if (startSec > 0) args.push('-ss', String(startSec));
  if (endSec > startSec) args.push('-to', String(endSec));
  if (volumeDb !== 0) args.push('-af', `volume=${volumeDb}dB`);
  args.push('-acodec', 'pcm_s16le', '-ar', '32000', '-ac', '2', outPath);
  await execFileAsync(FFMPEG, args, { timeout: 30000 });
  const peaks = await computeWaveformPeaks(outPath, 140);
  const meta = await probeMedia(outPath);
  return { filename: outName, fullPath: outPath, peaks, meta };
}

export async function computeWaveformPeaks(mediaPath, barCount = 140) {
  try {
    const { stdout } = await execFileAsync(FFMPEG, [
      '-v', 'quiet',
      '-i', mediaPath,
      '-ac', '1',
      '-ar', '4000',
      '-f', 's16le',
      'pipe:1',
    ], { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, timeout: 15000 });
    const samples = new Int16Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 2));
    if (!samples.length) return [];
    const step = Math.max(1, Math.floor(samples.length / barCount));
    const peaks = [];
    for (let i = 0; i < barCount; i++) {
      let maxAbs = 0;
      const start = i * step;
      const end = Math.min(samples.length, start + step);
      for (let j = start; j < end; j++) {
        const v = Math.abs(samples[j]);
        if (v > maxAbs) maxAbs = v;
      }
      peaks.push(Number(Math.max(0.06, Math.min(1, maxAbs / 32768)).toFixed(3)));
    }
    return peaks;
  } catch {
    return [];
  }
}

/**
 * Composes a complete multi-shot, multi-track long video MP4 via FFmpeg.
 * Supports arbitrary number of video clips (including multi-minute long films),
 * clip trimming, fade-in/out transitions, native 32kHz audio preservation,
 * and extra BGM / voiceover / SFX audio tracks with independent gain & offset.
 */
function formatSrtTime(sec) {
  const s = Math.max(0, Number(sec || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`;
}

export async function exportTimelineVideo({
  clips = [],
  audioTracks = [],
  subtitles = [],
  width = 1280,
  height = 720,
  fps = 24,
  outDir,
  title = 'long_film',
  resolvePath,
}) {
  if (!clips.length) {
    throw new Error('时间线上没有可导出的视频镜头');
  }
  fs.mkdirSync(outDir, { recursive: true });
  const tempDir = path.join(outDir, `_tmp_${uuidv4().slice(0, 8)}`);
  fs.mkdirSync(tempDir, { recursive: true });

  const normalizedSegments = [];
  let totalDuration = 0;

  try {
    const validExtraAudio = audioTracks.filter(t=>!t.muted).map((t,i)=>{
      const absPath=resolvePath(t.url||t.path);
      if(!absPath||!fs.existsSync(absPath))throw Error('找不到音轨 '+(t.title||t.url||i+1)+'，请重新关联或静音后导出');
      return {...t,absPath};
    });
    // 1. Normalize each clip (trim, scale+pad to uniform canvas, 24fps, fade-in/out, ensure stereo 32kHz audio)
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const srcPath = resolvePath(clip.url || clip.path);
      if (!srcPath || !fs.existsSync(srcPath)) {
        throw new Error(`找不到镜头素材文件: ${clip.title || clip.url}`);
      }
      const meta = await probeMedia(srcPath);
      const trimStart = Math.max(0, Number(clip.trimStart || 0));
      const sourceEnd = meta.videoDuration || meta.duration;
      const trimEnd = Number(clip.trimEnd)>0 ? Math.min(sourceEnd,Number(clip.trimEnd)) : sourceEnd;
      const clipDur=trimEnd-trimStart;
      if(!Number.isFinite(clipDur)||clipDur<=0)throw Error('第 '+(i+1)+' 个镜头的裁剪范围超出视频时长');
      const speed = Math.max(0.5, Math.min(2.0, Number(clip.speed || 1.0)));
      const effectiveDur = clipDur / speed;
      const fadeIn = Math.min(Number(clip.fadeIn || 0), effectiveDur * 0.4);
      const fadeOut = Math.min(Number(clip.fadeOut || 0), effectiveDur * 0.4);
      const nativeVol = clip.muteNative ? 0 : Math.max(0, Math.min(2.0, Number(clip.nativeVolume ?? 1.0)));

      const segPath = path.join(tempDir, `seg_${String(i).padStart(4, '0')}.mp4`);
      const vfParts = [
        `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black`,
        `format=yuv420p`,
      ];
      if (speed !== 1.0) vfParts.push(`setpts=${(1 / speed).toFixed(4)}*PTS`);
      vfParts.push(`fps=${fps}`);
      if (fadeIn > 0.01) vfParts.push(`fade=t=in:st=0:d=${fadeIn.toFixed(2)}`);
      if (fadeOut > 0.01) vfParts.push(`fade=t=out:st=${Math.max(0, effectiveDur - fadeOut).toFixed(2)}:d=${fadeOut.toFixed(2)}`);

      const args = ['-y'];
      if (trimStart > 0) args.push('-ss', trimStart.toFixed(3));
      args.push('-t', clipDur.toFixed(3), '-i', srcPath);
      if (!meta.hasAudio) {
        args.push('-f', 'lavfi', '-i', `anullsrc=channel_layout=stereo:sample_rate=32000`);
      }
      args.push('-t', effectiveDur.toFixed(3));
      args.push('-vf', vfParts.join(','));

      if (meta.hasAudio) {
        const afParts = [`aresample=32000`, `volume=${nativeVol.toFixed(2)}`];
        if (speed !== 1.0) afParts.push(`atempo=${speed.toFixed(2)}`);
        if (fadeIn > 0.01) afParts.push(`afade=t=in:st=0:d=${fadeIn.toFixed(2)}`);
        if (fadeOut > 0.01) afParts.push(`afade=t=out:st=${Math.max(0, effectiveDur - fadeOut).toFixed(2)}:d=${fadeOut.toFixed(2)}`);
        afParts.push('apad');
        args.push('-af', afParts.join(','));
        args.push('-map', '0:v:0', '-map', '0:a:0');
      } else {
        args.push('-map', '0:v:0', '-map', '1:a:0', '-shortest');
      }

      args.push(
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '18',
        '-c:a', 'aac',
        '-ar', '32000',
        '-ac', '2',
        '-b:a', '192k',
        segPath
      );

      await execFileAsync(FFMPEG, args, { timeout: 120000 });
      normalizedSegments.push(segPath);
      totalDuration += effectiveDur;
    }

    // 2. Concatenate all normalized segments cleanly
    const listFile = path.join(tempDir, 'concat.txt');
    const listBody = normalizedSegments.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');
    fs.writeFileSync(listFile, listBody, 'utf8');

    const concatPath = path.join(tempDir, 'concat_video.mp4');
    await execFileAsync(FFMPEG, [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', listFile,
      '-c', 'copy',
      concatPath,
    ], { timeout: 120000 });

    const safeTitle = title.replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_').slice(0, 32) || 'libtv_h3_film';
    const outFilename = `${safeTitle}_${Date.now()}_${uuidv4().slice(0,8)}.mp4`;
    let staged = concatPath;

    // 3. Optional extra audio tracks (voiceover / SFX / BGM) mixed on top of native stereo soundtrack
    if (validExtraAudio.length) {
      staged = path.join(tempDir, 'mixed.mp4');
      const mixArgs = ['-y', '-i', concatPath];
      const filterChains = ['[0:a]aresample=32000,volume=1.0[a0]'];
      const mixLabels = ['[a0]'];

      validExtraAudio.forEach((track, idx) => {
        const inputIdx = idx + 1;
        mixArgs.push('-i', track.absPath);
        const delayMs = Math.max(0, Math.round(Number(track.startTime || 0) * 1000));
        const vol = Math.max(0, Math.min(2.0, Number(track.volume ?? 0.65)));
        const label = `[ax${inputIdx}]`;
        filterChains.push(
          `[${inputIdx}:a]aresample=32000,aformat=channel_layouts=stereo,volume=${vol.toFixed(2)},adelay=${delayMs}|${delayMs}${label}`
        );
        mixLabels.push(label);
      });

      filterChains.push(
        `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:dropout_transition=2:normalize=0[aout]`
      );

      mixArgs.push(
        '-filter_complex', filterChains.join(';'),
        '-map', '0:v:0',
        '-map', '[aout]',
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-ar', '32000',
        '-ac', '2',
        '-b:a', '192k',
        '-movflags', '+faststart',
        staged
      );
      await execFileAsync(FFMPEG, mixArgs, { timeout: 120000 });
    }

    // 4. Optional burned-in SRT Chinese/English subtitles
    const validSubs = (subtitles || []).filter((s) => s && String(s.text || '').trim());
    if (validSubs.length > 0) {
      const srtPath = path.join(tempDir, 'subs.srt');
      const srtBody = validSubs
        .map(
          (s, idx) =>
            `${idx + 1}\n${formatSrtTime(s.startSec)} --> ${formatSrtTime(s.endSec)}\n${String(s.text).trim()}\n`
        )
        .join('\n');
      fs.writeFileSync(srtPath, srtBody, 'utf8');
      const subbedPath = path.join(tempDir, 'subbed_final.mp4');
      // Resolve the SRT relative to cwd. An apostrophe in the project folder
      // must not become part of the FFmpeg filter expression.
      const escapedSrt = 'subs.srt';
      await execFileAsync(
        FFMPEG,
        [
          '-y',
          '-i', staged,
          '-vf', `subtitles='${escapedSrt}':force_style='FontName=Microsoft YaHei,FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=1,MarginV=28'`,
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-crf', '18',
          '-c:a', 'copy',
          '-movflags', '+faststart',
          subbedPath,
        ],
        { timeout: 120000, cwd: tempDir }
      );
      staged = subbedPath;
    }

    const finalMeta = await probeMedia(staged);
    if (!finalMeta.videoCodec || !finalMeta.width || !finalMeta.height || !(finalMeta.videoDuration > 0))
      throw Error('导出未生成可播放的视频');
    const finalPath = path.join(outDir,outFilename);
    fs.renameSync(staged,finalPath);
    return {
      filename: outFilename,
      fullPath: finalPath,
      clipCount: clips.length,
      audioTrackCount: validExtraAudio.length,
      subtitleCount: validSubs.length,
      meta: finalMeta,
      estimatedDuration: Number(totalDuration.toFixed(2)),
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

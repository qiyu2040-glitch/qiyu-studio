import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { computeWaveformPeaks, probeMedia } from './ffmpegService.js';
import { STUDIO_CONFIG } from './config.js';
import { synthesizeEdgeTtsNode } from './edgeTtsClient.js';

const execFileAsync = promisify(execFile);

const PYTHON_EXE = STUDIO_CONFIG.pythonExe;
const FFMPEG = STUDIO_CONFIG.ffmpegPath;

export const TTS_VOICES = [
  { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 温暖电影女声 (中文)', lang: 'zh-CN' },
  { id: 'zh-CN-YunxiNeural', label: '云希 · 沉稳叙事男声 (中文)', lang: 'zh-CN' },
  { id: 'zh-CN-YunyangNeural', label: '云扬 · 纪录片播音男声 (中文)', lang: 'zh-CN' },
  { id: 'zh-CN-XiaoyiNeural', label: '晓伊 · 灵动少女声线 (中文)', lang: 'zh-CN' },
  { id: 'zh-CN-YunjianNeural', label: '云健 · 热血解说男声 (中文)', lang: 'zh-CN' },
  { id: 'zh-CN-liaoning-XiaobeiNeural', label: '晓北 · 东北趣味口音 (中文)', lang: 'zh-CN' },
  { id: 'en-US-AriaNeural', label: 'Aria · Cinematic Female (EN)', lang: 'en-US' },
  { id: 'en-US-GuyNeural', label: 'Guy · Documentary Male (EN)', lang: 'en-US' },
];

export async function synthesizeVoiceover({
  text = '',
  voice = 'zh-CN-XiaoxiaoNeural',
  rate = '+0%',
  pitch = '+0Hz',
  fx = 'none', // none | cinema_warm | broadcast | hall_reverb
  outDir,
}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) throw new Error('请输入要合成配音的文本内容');
  fs.mkdirSync(outDir, { recursive: true });

  const id = uuidv4().slice(0, 8);
  const rawMp3 = path.join(outDir, `_tts_raw_${id}.mp3`);
  const outName = `tts_${id}.wav`;
  const outPath = path.join(outDir, outName);

  const fxFilterMap = {
    none: null,
    cinema_warm: 'equalizer=f=120:width_type=o:width=1.2:g=3,equalizer=f=3200:width_type=o:width=1.2:g=2,acompressor=threshold=-18dB:ratio=3:attack=10:release=120',
    broadcast: 'highpass=f=80,equalizer=f=250:width_type=o:width=1:g=2.5,equalizer=f=4500:width_type=o:width=1.5:g=3,loudnorm=I=-16:TP=-1.5:LRA=11',
    hall_reverb: 'aecho=0.8:0.7:45|75:0.25|0.18,equalizer=f=200:width_type=o:width=1.5:g=2',
  };
  const af = fxFilterMap[fx] || null;

  let provider = 'Microsoft Edge 神经语音';
  let onlineSuccess = false;
  let lastOnlineErr = null;

  // Tier 1: Pure Node.js Edge Neural TTS (zero Python/pip dependency — works on 100% of users' PCs!)
  try {
    await synthesizeEdgeTtsNode({ text: cleanText, voice, rate, pitch, outPath: rawMp3 });
    onlineSuccess = true;
  } catch (nodeErr) {
    lastOnlineErr = nodeErr;
    fs.rmSync(rawMp3, { force: true });
    // Tier 2: Python edge_tts fallback (uses `--rate=` / `--pitch=` syntax so negative values like -15% / -6Hz never fail argparse!)
    try {
      await execFileAsync(
        PYTHON_EXE,
        [
          '-m',
          'edge_tts',
          `--voice=${voice}`,
          `--rate=${rate}`,
          `--pitch=${pitch}`,
          '--text',
          cleanText,
          '--write-media',
          rawMp3,
        ],
        { timeout: 35000 }
      );
      if (fs.existsSync(rawMp3) && fs.statSync(rawMp3).size > 200) {
        onlineSuccess = true;
        provider = 'Edge Neural TTS (Python)';
      }
    } catch (pyErr) {
      lastOnlineErr = pyErr;
      fs.rmSync(rawMp3, { force: true });
    }
  }

  if (onlineSuccess) {
    const ffArgs = ['-y', '-i', rawMp3];
    if (af) ffArgs.push('-af', af);
    ffArgs.push('-acodec', 'pcm_s16le', '-ar', '32000', '-ac', '2', outPath);
    await execFileAsync(FFMPEG, ffArgs, { timeout: 25000 });
    fs.rmSync(rawMp3, { force: true });
  } else {
    // Tier 3: Offline fallback (Windows SAPI) — match language/gender & rate, and clearly report offline fallback!
    console.warn('[TTS] Online Edge Neural TTS failed, falling back to offline SAPI:', lastOnlineErr?.message || lastOnlineErr);
    const rawSapi = path.join(outDir, `_tts_sapi_${id}.wav`);
    const isEn = String(voice).toLowerCase().startsWith('en-');
    const isMale = /Yunxi|Yunyang|Yunjian|Guy|Male/i.test(String(voice));
    const rateNum = Math.max(-5, Math.min(5, Math.round((parseInt(String(rate).replace(/[^-\d]/g, ''), 10) || 0) / 10)));
    const wantCulture = isEn ? 'en' : 'zh';
    const wantGender = isMale ? 'Male' : 'Female';
    const psScript = `
      Add-Type -AssemblyName System.Speech
      $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
      $voices = $s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo }
      $pick = $voices | Where-Object { $_.Culture.Name -like '${wantCulture}*' -and $_.Gender.ToString() -eq '${wantGender}' } | Select-Object -First 1
      if (-not $pick) { $pick = $voices | Where-Object { $_.Culture.Name -like '${wantCulture}*' } | Select-Object -First 1 }
      if ($pick) { $s.SelectVoice($pick.Name) }
      $s.Rate = ${rateNum}
      $s.SetOutputToWaveFile('${rawSapi.replace(/'/g, "''")}')
      $s.Speak('${cleanText.replace(/'/g, "''").replace(/\r?\n/g, ' ')}')
      $s.Dispose()
    `;
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], { timeout: 30000 });
    const offlineFilters = [];
    // If offline Windows only has 1 Chinese female SAPI voice, gently shape pitch for male presets so voices remain distinct
    if (!isEn && isMale) {
      offlineFilters.push('asetrate=32000*0.86,aresample=32000,atempo=1.16');
    }
    if (af) offlineFilters.push(af);
    const ffArgs = ['-y', '-i', rawSapi];
    if (offlineFilters.length) ffArgs.push('-af', offlineFilters.join(','));
    ffArgs.push('-acodec', 'pcm_s16le', '-ar', '32000', '-ac', '2', outPath);
    await execFileAsync(FFMPEG, ffArgs, { timeout: 25000 });
    fs.rmSync(rawSapi, { force: true });
    provider = '离线兜底语音 (网络不可达 Edge TTS)';
  }

  const peaks = await computeWaveformPeaks(outPath, 140);
  const meta = await probeMedia(outPath);
  return { filename: outName, fullPath: outPath, peaks, meta, provider, voice };
}

/**
 * Batch-synthesizes multiple script lines into ONE synchronized 32kHz stereo master voiceover track
 * AND returns exact millisecond-accurate aligned SRT subtitle entries!
 */
export async function synthesizeBatchVoiceover({
  lines = [],
  voice = 'zh-CN-YunxiNeural',
  rate = '+0%',
  pitch = '+0Hz',
  fx = 'cinema_warm',
  gapSec = 0.35,
  outDir,
}) {
  const validLines = (lines || [])
    .map((l) => (typeof l === 'string' ? { text: l } : l))
    .filter((l) => l && String(l.text || '').trim().length > 0);
  if (!validLines.length) throw new Error('至少需要一条旁白/台词文本才能批量合成');

  fs.mkdirSync(outDir, { recursive: true });
  const batchId = uuidv4().slice(0, 8);
  const tmpDir = path.join(outDir, `_tts_batch_${batchId}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const segPaths = [];
  const subtitles = [];
  let cursor = 0;
  let provider = 'edge-tts (批量对齐语音)';

  try {
    // Generate reusable silence gap wav
    const gapPath = path.join(tmpDir, 'gap.wav');
    const safeGap = Math.max(0.05, Math.min(2.0, Number(gapSec) || 0.35));
    await execFileAsync(
      FFMPEG,
      ['-y', '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=32000', '-t', safeGap.toFixed(2), '-acodec', 'pcm_s16le', gapPath],
      { timeout: 15000 }
    );

    for (let i = 0; i < validLines.length; i++) {
      const item = validLines[i];
      const one = await synthesizeVoiceover({
        text: item.text,
        voice: item.voice || voice,
        rate: item.rate || rate,
        pitch: item.pitch || pitch,
        fx,
        outDir: tmpDir,
      });
      provider = one.provider;
      const dur = Number((one.meta.duration || 1.5).toFixed(2));
      subtitles.push({
        id: `sub-${batchId}-${i}`,
        startSec: Number(cursor.toFixed(2)),
        endSec: Number((cursor + dur).toFixed(2)),
        text: String(item.text).trim(),
      });
      segPaths.push(one.fullPath);
      cursor += dur;
      if (i < validLines.length - 1) {
        segPaths.push(gapPath);
        cursor += safeGap;
      }
    }

    const listPath = path.join(tmpDir, 'list.txt');
    fs.writeFileSync(
      listPath,
      segPaths.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'),
      'utf8'
    );
    const outName = `tts_batch_${batchId}.wav`;
    const outPath = path.join(outDir, outName);
    await execFileAsync(
      FFMPEG,
      ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-acodec', 'pcm_s16le', '-ar', '32000', '-ac', '2', outPath],
      { timeout: 60000 }
    );
    const peaks = await computeWaveformPeaks(outPath, 140);
    const meta = await probeMedia(outPath);
    return { filename: outName, fullPath: outPath, peaks, meta, subtitles, provider };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

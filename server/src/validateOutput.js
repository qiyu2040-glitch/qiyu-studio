import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { STUDIO_CONFIG } from './config.js';
import { probeMedia } from './ffmpegService.js';

const run = promisify(execFile);

// Inspect the staged file, never the public name. Do not re-encode the saved bytes.
export async function validateOutput(file, kind, signal, buffer) {
  signal?.throwIfAborted();
  try {
    if (kind === 'image') {
      // On Windows libvips may cache the original file handle, blocking rename/unlink.
      const image = sharp(buffer || await readFile(file, { signal }), { failOn: 'warning', sequentialRead: true });
      const { width, height } = await image.metadata();
      if (!(width > 0 && height > 0)) throw Error('缺少图片尺寸');
      // Metadata alone accepts truncated images. A tiny sink avoids allocating raw full-size output.
      await image.resize(1, 1, { fit: 'fill' }).raw().toBuffer();
      signal?.throwIfAborted();
      return { width, height };
    }
    const audio = kind === 'audio';
    // Require a decodable frame too. A valid MP4 header can survive a broken download.
    const { stdout } = await run(STUDIO_CONFIG.ffmpegPath, [
      '-nostdin', '-v', 'error', '-xerror', '-threads', '1',
      '-protocol_whitelist', 'file,pipe', '-i', file,
      '-map', audio ? '0:a:0' : '0:V:0', audio ? '-frames:a' : '-frames:v', '1',
      '-threads', '1', '-f', 'framecrc', 'pipe:1',
    ], { windowsHide: true, timeout: 30000, signal });
    if (!/^0,\s*/m.test(stdout)) throw Error('缺少可解码的帧');
    signal?.throwIfAborted();
    const meta = await probeMedia(file);
    signal?.throwIfAborted();
    if (audio ? !meta.hasAudio : !(meta.width > 0 && meta.height > 0 && meta.duration > 0)) {
      throw Error('音视频信息不完整');
    }
    return meta;
  } catch (error) {
    signal?.throwIfAborted();
    if (error?.code === 'ENOENT' || /找不到 ffprobe/i.test(error.message))
      throw Error('输出校验失败，请检查 FFmpeg 和 FFprobe 的安装路径');
    throw new Error('输出文件校验失败，媒体无效、已损坏或无法解码', { cause: error });
  }
}

import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';

/**
 * Fit a depth/control image into the target width×height using contain + black padding
 * so tall full-body poses (e.g. 9:16/2:3) never lose head or feet when rendering 1:1 or 16:9.
 */
export async function fitControlImageToAspect(localPath, width, height) {
  const targetW = Math.max(64, Math.round(Number(width) || 0));
  const targetH = Math.max(64, Math.round(Number(height) || 0));
  if (!localPath || !targetW || !targetH) {
    throw new Error('fitControlImageToAspect requires valid path and dimensions');
  }
  const src = sharp(localPath, { limitInputPixels: 64e6 }).rotate();
  const meta = await src.metadata();
  const srcW = Number(meta.width || 0);
  const srcH = Number(meta.height || 0);
  const buffer = await src
    .resize(targetW, targetH, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 1 },
      kernel: sharp.kernel.lanczos3,
    })
    .png()
    .toBuffer();
  const padded = Boolean(
    srcW > 0 && srcH > 0 && Math.abs(srcW / srcH - targetW / targetH) / (targetW / targetH) > 0.02
  );
  return { buffer, width: targetW, height: targetH, srcWidth: srcW, srcHeight: srcH, padded };
}

export function mediaPreview(app, assets, config) {
  let tail = Promise.resolve();
  const running = new Map();
  app.get('/api/v2/preview', async (req, res) => {
    const url = req.query.url;
    if (
      typeof url !== 'string' ||
      !/^\/(?:media|exports)\/[^\\/?:]+[.](png|jpg|jpeg|webp|avif|gif|mp4|webm|mov|mkv|m4v)$/i.test(url)
    )
      return res.sendStatus(400);
    const file = assets.resolveMediaPath(url);
    if (!file || !fs.existsSync(file) || !fs.lstatSync(file).isFile()) return res.sendStatus(404);
    const size = req.query.large === '1' ? 768 : 320;
    const key = file + '|' + size;
    const produce = async () => {
      if (/\.(mp4|webm|mov|mkv|m4v)$/i.test(file)) {
        const { stdout } = await promisify(execFile)(
          config.ffmpegPath,
          [
            '-v',
            'error',
            '-nostdin',
            '-protocol_whitelist',
            'file,pipe',
            '-threads',
            '1',
            '-i',
            file,
            '-frames:v',
            '1',
            '-vf',
            'scale=' + size + ':' + size + ':force_original_aspect_ratio=decrease',
            '-threads',
            '1',
            '-f',
            'image2pipe',
            '-c:v',
            'mjpeg',
            'pipe:1',
          ],
          { encoding: 'buffer', timeout: 15000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
        );
        if (!stdout.length) throw Error('empty');
        return stdout;
      }
      return sharp(file)
        .rotate()
        .resize(size, size, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 83 })
        .toBuffer();
    };
    try {
      if (!running.has(key)) {
        const task = tail.then(produce).finally(() => running.delete(key));
        tail = task.then(
          () => {},
          () => {},
        );
        running.set(key, task);
      }
      const data = await running.get(key);
      res
        .set('Cache-Control', 'private,max-age=3600')
        .type(data[0] === 255 ? 'image/jpeg' : 'image/webp')
        .send(data);
    } catch {
      res.sendStatus(422);
    }
  });
}

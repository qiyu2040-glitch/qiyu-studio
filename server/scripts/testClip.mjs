import {execFileSync} from 'node:child_process';
import {STUDIO_CONFIG} from '../src/config.js';
export const videoFixture = execFileSync(STUDIO_CONFIG.ffmpegPath,
  ['-nostdin','-v','error','-f','lavfi','-i','color=c=blue:s=64x64:r=12:d=1',
   '-c:v','libx264','-threads','1','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'],{windowsHide:true});

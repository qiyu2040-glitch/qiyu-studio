import { useState } from 'react';
import { ArrowRight, ArrowUp, Focus, Lock, Orbit } from 'lucide-react';

const motions: Partial<Record<string, [string, typeof ArrowRight]>> = {
  push: ['cinema', Focus],
  track: ['fast', ArrowRight],
  orbit: ['kiss_camera', Orbit],
  crane: ['wide', ArrowUp],
  locked: ['steady', Lock],
};
export const captions: Record<string, string> = {
  cinema: '暖逆光 · 35mm 胶片',
  cyber: '霓虹反射 · 雨夜',
  guofeng: '墨色层次 · 留白',
  anime: '赛璐璐光影',
  docu: '自然光 · 现场感',
  scifi: '金属结构 · 太空尺度',
  'teal-amber': '冷阴影与暖高光',
  noir: '深黑阴影 · 强轮廓',
  golden: '低角度金色阳光',
  ice: '冰蓝阴影 · 冷白高光',
  pastel: '低饱和 · 柔和反差',
  rule3: '主体置于三分线',
  sym: '中轴对齐 · 两侧平衡',
  low: '从下向上强化高度',
  closeup: '主体细节 · 背景虚化',
  wide: '大场景衬托小主体',
  slow: '长镜头 · 留出停顿',
  steady: '动作自然衔接',
  fast: '短镜头 · 强节拍',
  slomo: '拉长动作关键瞬间',
  push: '逐步靠近主体',
  track: '平行跟随主体移动',
  orbit: '绕主体转动约 45°',
  crane: '抬升视点展开全景',
  locked: '机位不动 · 主体运动',
  bullet_time: '凝住动作 · 变换视点',
  spiral_ascent: '旋转上升',
  truman_show: '现实与布景交错',
  kiss_camera: '近距离绕拍',
  art_explosion: '色彩向外迸发',
  four_seasons: '同一场景季节更替',
  blooming: '花朵接连绽放',
  dark_magic: '暗紫能量汇聚',
  fire_breath: '火焰喷涌',
  storm_magic: '风暴与闪电',
};
export function PlazaPreview({
  id,
  small = false,
  palette,
  study = false,
}: {
  study?: boolean;
  id: string;
  small?: boolean;
  palette?: string;
}) {
  const [playing, play] = useState(false);
  const [image, Icon] = motions[id] || [id, null];
  return (
    <span
      onMouseEnter={() => Icon && !small && play(true)}
      onMouseLeave={() => play(false)}
      data-motion={id}
      className={
        'relative block shrink-0 overflow-hidden ' + (small ? 'h-9 w-9 rounded-lg' : 'aspect-[5/4] w-full')
      }
    >
      <img
        loading="lazy"
        alt=""
        src={study ? '/plaza/study-' + id + '.jpg' : Icon ? '/plaza/' + id + '.jpg' : '/plaza/' + image + '.webp'}
        className="h-full w-full object-cover transition-transform duration-300 motion-safe:group-hover:scale-105"
      />
      {playing && (
        <video
          muted
          autoPlay
          playsInline
          loop
          src={'/plaza/' + id + '.mp4'}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      {Icon && (
        <Icon
          size={small ? 16 : 26}
          className="absolute bottom-1 right-1 rounded-full bg-black/60 p-1 text-white"
        />
      )}
      {!small && id === 'rule3' && (
        <svg viewBox="0 0 120 96" className="absolute inset-0 w-full">
          <path d="M40 0V96M80 0V96M0 32H120M0 64H120" stroke="white" strokeOpacity=".65" strokeWidth=".8" />
        </svg>
      )}
      {palette && <span className="absolute inset-x-0 bottom-0 h-2" style={{ background: palette }} />}
    </span>
  );
}

import { useState } from 'react';

export function previewUrl(url: string, large = false) {
  return /^\/(media|exports)\/[^/]+\.(png|jpe?g|webp|avif|gif|mp4|webm|mov|mkv|m4v)$/i.test(url)
    ? '/api/v2/preview?url=' + encodeURIComponent(url) + (large ? '&large=1' : '')
    : undefined;
}
export function PreviewTile({ url, name, video }: { url: string; name?: string; video?: boolean }) {
  const [hover, play] = useState(false),
    [failed, fail] = useState(false);
  const thumb = previewUrl(url);
  return (
    <span className="block h-full w-full" onMouseEnter={() => play(true)} onMouseLeave={() => play(false)}>
      {video && (hover || !thumb || failed) ? (
        <video
          muted
          loop
          playsInline
          autoPlay={hover}
          preload="metadata"
          src={url}
          className="w-full h-full object-cover"
        />
      ) : (
        <img
          src={!thumb || failed ? url : thumb}
          alt={name || ''}
          loading="lazy"
          decoding="async"
          onError={() => fail(true)}
          className="w-full h-full object-cover"
          draggable={false}
        />
      )}
    </span>
  );
}

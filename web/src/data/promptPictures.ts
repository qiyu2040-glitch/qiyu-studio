// Keep the user's spelling in the editor. Resolve the current image slots again
// at submission so old prompts, pasted text and newly connected images agree.
export interface PictureMention {
  start: number;
  token: string;
  index: number;
}

export function pictureMentions(text: string, hasImage: (index: number) => boolean): PictureMention[] {
  const result: PictureMention[] = [];
  const re = /<Picture\s*(\d+)>|([@＠][ \t　]*)?图(?:片)?[ \t　]*([0-9０-９]+)/gi;
  for (const match of text.matchAll(re)) {
    const [token, legacy, at, digits] = match;
    const start = match.index!;
    const index = Number((legacy || digits).normalize('NFKC'));
    if (!legacy) {
      if (!hasImage(index)) continue;
      const before = text.slice(0, start);
      // Avoid URLs, filenames, image counts, ratios and resolution descriptions.
      if (/(?:https?:\/\/|www\.)[^\s]*$/i.test(before)) continue;
      if (!at && (/[构出制绘截底修生原贴抠拼全组视附配地图@＠/\\]$/.test(before) ||
          /^(?:[ \t　]*(?:张|幅|份|秒|帧|次|个|倍|像素|[x×:：.]\s*\d|[kKpP]\b)|\.[a-z])/i.test(text.slice(start + token.length)))) continue;
    }
    result.push({ start, token, index });
  }
  return result;
}

export function normalizePictureMentions(text: string, count: number) {
  let out = '', cursor = 0;
  for (const {start, token, index} of pictureMentions(text, n => n > 0 && n <= count)) {
    if (token.startsWith('<')) continue;
    out += text.slice(cursor, start) + '<Picture ' + index + '>';
    cursor = start + token.length;
  }
  return out + text.slice(cursor);
}

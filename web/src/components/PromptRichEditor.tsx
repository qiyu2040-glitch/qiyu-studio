import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';

export interface PromptRefVisual {
  picIdx: number;
  picTag: string;
  title: string;
  thumbUrl?: string;
  isVideoThumb?: boolean;
}

export interface PromptRichEditorHandle {
  focus: () => void;
  insertTokenAtCursor: (token: string, opts?: { replaceMention?: boolean; thumbOverride?: { thumbUrl?: string; title?: string; picIdx?: number } }) => void;
}

interface Props {
  value: string;
  onChange: (nextValue: string) => void;
  visualRefs: PromptRefVisual[];
  placeholder?: string;
  minHeightPx?: number;
  maxHeightPx?: number;
  onFocus?: () => void;
  onBlur?: () => void;
  onMentionStateChange?: (query: string | null) => void;
}

const TOKEN_RE = /(<Picture\s+(\d+)>)/gi;

function createPillElement(
  token: string,
  picIdx: number,
  visual?: { thumbUrl?: string; title?: string; isVideoThumb?: boolean }
): HTMLSpanElement {
  const pill = document.createElement('span');
  pill.setAttribute('contenteditable', 'false');
  pill.setAttribute('data-prompt-token', token);
  pill.title = visual?.title ? `${token} · ${visual.title}` : token;
  pill.className =
    'inline-flex items-center gap-1.5 rounded-[7px] border border-white/[0.12] bg-[#2a2b30] pl-1 pr-2 py-[1px] mx-[2px] align-middle text-[12px] font-medium leading-[1.35] text-zinc-100 select-none shadow-sm';

  if (visual?.thumbUrl && !visual.isVideoThumb) {
    const img = document.createElement('img');
    img.src = visual.thumbUrl;
    img.alt = `图片 ${picIdx}`;
    img.draggable = false;
    img.className = 'h-[18px] w-[18px] shrink-0 rounded-[4px] object-cover pointer-events-none';
    pill.appendChild(img);
  } else {
    const badge = document.createElement('span');
    badge.className =
      'inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] bg-sky-500/25 text-[10px] font-semibold text-sky-200 pointer-events-none';
    badge.textContent = String(picIdx);
    pill.appendChild(badge);
  }

  const label = document.createElement('span');
  label.className = 'pointer-events-none whitespace-nowrap';
  label.textContent = `图片 ${picIdx}`;
  pill.appendChild(label);

  return pill;
}

function serializeDom(root: HTMLElement): string {
  const parts: string[] = [];

  const walk = (node: Node, isRootChild: boolean, index: number) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push((node.nodeValue || '').replace(/\u200B/g, ''));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;

    const token = el.getAttribute('data-prompt-token');
    if (token) {
      parts.push(token);
      return;
    }

    const tag = el.tagName;
    if (tag === 'BR') {
      // Ignore browser's lone trailing <br> sentinel inside an otherwise empty block
      const next = el.nextSibling;
      if (isRootChild && !next && parts.length === 0) return;
      parts.push('\n');
      return;
    }

    const isBlock = tag === 'DIV' || tag === 'P' || tag === 'LI';
    if (isBlock && index > 0) {
      parts.push('\n');
    }

    const kids = Array.from(el.childNodes);
    kids.forEach((child, ci) => {
      // Inside a block like <div><br></div>, the block itself already represents the newline
      if (isBlock && kids.length === 1 && child.nodeType === Node.ELEMENT_NODE && (child as HTMLElement).tagName === 'BR') {
        return;
      }
      walk(child, false, ci);
    });
  };

  Array.from(root.childNodes).forEach((child, idx) => walk(child, true, idx));
  return parts.join('');
}

function buildFragmentFromPrompt(
  text: string,
  refByIndex: Map<number, PromptRefVisual>
): DocumentFragment {
  const frag = document.createDocumentFragment();
  if (!text) return frag;

  let lastIdx = 0;
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(text)) !== null) {
    if (m.index > lastIdx) {
      frag.appendChild(document.createTextNode(text.slice(lastIdx, m.index)));
    }
    const picIdx = Number(m[2]);
    const normalizedToken = `<Picture ${picIdx}>`;
    const ref = refByIndex.get(picIdx);
    frag.appendChild(createPillElement(normalizedToken, picIdx, ref));
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < text.length) {
    frag.appendChild(document.createTextNode(text.slice(lastIdx)));
  }
  return frag;
}

// Capture the exact trigger before a menu input can take the DOM selection.
function mentionAtCaret(root: HTMLElement): Range | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return null;
  const range = selection.getRangeAt(0).cloneRange();
  if (!root.contains(range.startContainer)) return null;
  let node: Node | null = range.startContainer;
  let end = range.startOffset;
  if (!(node instanceof Text)) {
    node = node.childNodes[end - 1] || null;
    end = node?.textContent?.length || 0;
  }
  // IMEs and paste can split a query into adjacent text nodes. Stop at chips and line breaks.
  while (node instanceof Text) {
    const prefix = node.data.slice(0, end);
    const at = Math.max(prefix.lastIndexOf('@'), prefix.lastIndexOf('＠'));
    if (/\s/.test(prefix.slice(at + 1))) return null;
    if (at >= 0) {
      range.setStart(node, at);
      return range;
    }
    node = node.previousSibling;
    end = node?.textContent?.length || 0;
  }
  return null;
}

export const PromptRichEditor = forwardRef<PromptRichEditorHandle, Props>(
  (
    {
      value,
      onChange,
      visualRefs,
      placeholder = '描述你想要生成的画面，@ 引用素材',
      minHeightPx = 68,
      maxHeightPx = 190,
      onFocus,
      onBlur,
      onMentionStateChange,
    },
    ref
  ) => {
    const editorRef = useRef<HTMLDivElement>(null);
    const savedRangeRef = useRef<Range | null>(null);
    const mentionRangeRef = useRef<Range | null>(null);
    const isComposingRef = useRef(false);
    const lastEmittedRef = useRef<string | null>(null);
    const lastThumbsSigRef = useRef<string>('');

    const refByIndex = useMemo(() => {
      const map = new Map<number, PromptRefVisual>();
      for (const item of visualRefs) {
        map.set(item.picIdx, item);
      }
      return map;
    }, [visualRefs]);

    const thumbsSignature = useMemo(
      () => visualRefs.map((r) => `${r.picIdx}:${r.thumbUrl || ''}`).join('|'),
      [visualRefs]
    );

    const saveSelection = () => {
      const root = editorRef.current;
      const sel = window.getSelection();
      if (!root || !sel || sel.rangeCount === 0) return;
      const r = sel.getRangeAt(0);
      if (root.contains(r.startContainer) && root.contains(r.endContainer)) {
        savedRangeRef.current = r.cloneRange();
      }
    };

    const detectMention = () => {
      if (!onMentionStateChange) return;
      const root = editorRef.current;
      if (!root) return;
      const trigger = mentionAtCaret(root);
      mentionRangeRef.current = trigger;
      onMentionStateChange(trigger ? trigger.toString().slice(1) : null);
    };

    const emitChange = () => {
      const root = editorRef.current;
      if (!root) return;
      const next = serializeDom(root);
      lastEmittedRef.current = next;
      onChange(next);
      saveSelection();
      detectMention();
    };

    // Sync external value changes OR thumbnail updates into DOM cleanly
    useEffect(() => {
      const root = editorRef.current;
      if (!root || isComposingRef.current) return;

      const valueChangedExternally = value !== lastEmittedRef.current;
      const thumbsChanged = thumbsSignature !== lastThumbsSigRef.current;

      if (!valueChangedExternally && !thumbsChanged) return;

      if (!valueChangedExternally && thumbsChanged) {
        // Update existing pill thumbnails in-place without disturbing caret!
        lastThumbsSigRef.current = thumbsSignature;
        root.querySelectorAll<HTMLElement>('[data-prompt-token]').forEach((pill) => {
          const tok = pill.getAttribute('data-prompt-token') || '';
          const m = /<Picture\s+(\d+)>/i.exec(tok);
          if (!m) return;
          const idx = Number(m[1]);
          const fresh = createPillElement(`<Picture ${idx}>`, idx, refByIndex.get(idx));
          pill.replaceWith(fresh);
        });
        return;
      }

      lastEmittedRef.current = value;
      lastThumbsSigRef.current = thumbsSignature;
      root.innerHTML = '';
      if (value) {
        root.appendChild(buildFragmentFromPrompt(value, refByIndex));
      }
      savedRangeRef.current = null;
      mentionRangeRef.current = null;
    }, [value, refByIndex, thumbsSignature]);

    useEffect(() => {
      const onSelChange = () => saveSelection();
      document.addEventListener('selectionchange', onSelChange);
      return () => document.removeEventListener('selectionchange', onSelChange);
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          editorRef.current?.focus();
        },
        insertTokenAtCursor: (token, opts) => {
          const root = editorRef.current;
          if (!root) return;
          const trigger = opts?.replaceMention ? mentionRangeRef.current?.cloneRange() : null;
          mentionRangeRef.current = null;

          const sel = window.getSelection();
          if (!sel) return;

          let range: Range;
          if (trigger && root.contains(trigger.commonAncestorContainer) && /^[@＠]/.test(trigger.toString())) {
            range = trigger;
          } else if (sel.rangeCount > 0 && root.contains(sel.getRangeAt(0).commonAncestorContainer)) {
            range = sel.getRangeAt(0).cloneRange();
          } else if (savedRangeRef.current && root.contains(savedRangeRef.current.startContainer)) {
            range = savedRangeRef.current.cloneRange();
          } else {
            range = document.createRange();
            range.selectNodeContents(root);
            range.collapse(false);
          }

          root.focus({ preventScroll: true });
          range.deleteContents();

          const m = /<Picture\s+(\d+)>/i.exec(token);
          let insertNode: Node;
          if (m) {
            const idx = opts?.thumbOverride?.picIdx || Number(m[1]);
            const visual = opts?.thumbOverride?.thumbUrl
              ? { thumbUrl: opts.thumbOverride.thumbUrl, title: opts.thumbOverride.title }
              : refByIndex.get(idx);
            insertNode = createPillElement(`<Picture ${idx}>`, idx, visual);
          } else {
            insertNode = document.createTextNode(token);
          }

          range.insertNode(insertNode);

          // Place a clean trailing space & move caret immediately after it
          const spaceNode = document.createTextNode(' ');
          if (insertNode.parentNode) {
            insertNode.parentNode.insertBefore(spaceNode, insertNode.nextSibling);
          }

          const afterRange = document.createRange();
          afterRange.setStart(spaceNode, 1);
          afterRange.collapse(true);
          sel.removeAllRanges();
          sel.addRange(afterRange);
          savedRangeRef.current = afterRange.cloneRange();

          // Ensure newly inserted pill is scrolled into view
          if (insertNode instanceof HTMLElement) {
            insertNode.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }

          const next = serializeDom(root);
          lastEmittedRef.current = next;
          onChange(next);
          onMentionStateChange?.(null);
        },
      }),
      [onChange, onMentionStateChange, refByIndex]
    );

    const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
      e.preventDefault();
      const plain = e.clipboardData.getData('text/plain');
      if (!plain) return;
      const root = editorRef.current;
      const sel = window.getSelection();
      if (!root || !sel || sel.rangeCount === 0) return;

      const range = sel.getRangeAt(0);
      if (!root.contains(range.startContainer)) return;
      range.deleteContents();

      const frag = buildFragmentFromPrompt(plain, refByIndex);
      const lastInserted = frag.lastChild;
      range.insertNode(frag);

      if (lastInserted) {
        const after = document.createRange();
        if (lastInserted.nodeType === Node.TEXT_NODE) {
          after.setStart(lastInserted, (lastInserted.nodeValue || '').length);
        } else {
          after.setStartAfter(lastInserted);
        }
        after.collapse(true);
        sel.removeAllRanges();
        sel.addRange(after);
        savedRangeRef.current = after.cloneRange();
      }
      emitChange();
    };

    const handleCopy = (e: React.ClipboardEvent<HTMLDivElement>) => {
      const sel = window.getSelection();
      const root = editorRef.current;
      if (!sel || !root || sel.rangeCount === 0 || sel.isCollapsed) return;
      const range = sel.getRangeAt(0);
      if (!root.contains(range.startContainer)) return;
      const tmp = document.createElement('div');
      tmp.appendChild(range.cloneContents());
      e.clipboardData.setData('text/plain', serializeDom(tmp));
      e.preventDefault();
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      // Allow plain Enter to insert newline cleanly without weird browser <p> wrapping
      if (e.key === 'Escape') {
        mentionRangeRef.current = null;
        onMentionStateChange?.(null);
      }
    };

    return (
      <div className="relative w-full">
        {!value && (
          <div className="pointer-events-none absolute inset-0 text-[13px] leading-relaxed text-zinc-500 select-none">
            {placeholder}
          </div>
        )}
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          style={{ minHeight: minHeightPx, maxHeight: maxHeightPx }}
          onInput={() => {
            if (!isComposingRef.current) emitChange();
          }}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
            emitChange();
          }}
          onKeyUp={(e) => {
            if (e.key === 'Escape') return;
            saveSelection();
            if (!isComposingRef.current) detectMention();
          }}
          onMouseUp={() => {
            saveSelection();
            detectMention();
          }}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onCopy={handleCopy}
          onFocus={() => {
            saveSelection();
            onFocus?.();
          }}
          onBlur={() => {
            saveSelection();
            onBlur?.();
          }}
          className="w-full overflow-y-auto whitespace-pre-wrap break-words bg-transparent text-[13px] leading-relaxed text-zinc-100 outline-none select-text"
        />
      </div>
    );
  }
);

PromptRichEditor.displayName = 'PromptRichEditor';

import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

// This preference controls presentation only. No project, credential or generation state.
export function useAdvancedOptions(area: string) {
  const key = 'qiyu.ui.advanced.v1.' + area;
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(key) === '1'; } catch { return false; }
  });
  function toggle() {
    setOpen(!open);
    try { localStorage.setItem(key, open ? '0' : '1'); } catch { /* Keep the in-memory choice. */ }
  }
  return { open, toggle };
}

type ToggleProps = ReturnType<typeof useAdvancedOptions> & { label: string; controls?: string };
export function AdvancedToggle({ open, toggle, label, controls }: ToggleProps) {
  return (
    <button type="button" className="qiyu-advanced-toggle" onClick={toggle}
      aria-label={label + '高级选项'} aria-expanded={open} aria-controls={controls}>
      高级选项<ChevronDown aria-hidden="true" size={13}/>
    </button>
  );
}

type Props = { area: string; label: string; summary: string; active?: boolean; children: ReactNode };
export function AdvancedOptions({ area, label, summary, active, children }: Props) {
  const preference = useAdvancedOptions(area);
  const id = useId();
  return (
    <div data-advanced-area={area} className="min-w-0 shrink-0">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className={active ? 'text-xs text-sky-300' : 'text-xs text-zinc-400'}>{summary}</span>
        <AdvancedToggle {...preference} label={label} controls={id} />
      </div>
      {/* Keep uncontrolled inputs, drafts and subscriptions alive across toggles. */}
      <div id={id} hidden={!preference.open}>
        <div className="space-y-2.5 pt-2.5">{children}</div>
      </div>
    </div>
  );
}

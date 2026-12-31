import { AdvancedOptions } from '../AdvancedOptions';
import { VersionChoices, type VersionPolicy } from '../EditorTransfer';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Scissors,
  Download,
  RefreshCw,
  ArrowLeft,
  ArrowRight,
  Trash2,
  Volume2,
  VolumeX,
  Music,
  Film,
  Copy,
  Loader2,
  Upload,
  Subtitles,
  Plus,
  Sparkles,
  Play,
  Pause,
  SkipBack,
  Mic,
} from 'lucide-react';
import type { CanvasNode, EditorState, SubtitleEntry, TimelineAudioTrack, TimelineClip } from '../../types/canvas';
import { useStudioStore } from '../../store/studioStore';
import { api } from '../../services/api';

import {sourceScript,voiceLines} from '../../data/storyboard';
interface Props {
  node: CanvasNode;
  onClose: () => void;
}

/**
 * UI-Decoupled Multi-Track Video Editor (`剪辑器`)
 * Aggregates generated MiniMax H3 video clips + native 32kHz audio + external BGM/SFX/voiceover tracks
 * and exports multi-minute complete MP4 films via real local FFmpeg.
 */
export const EditorPanel: React.FC<Props> = ({ node, onClose }) => {
  const nodes = useStudioStore((s) => s.nodes);
  const assets = useStudioStore((s) => s.assets);
  const updateNode = useStudioStore((s) => s.updateNode);
  const refreshAssets = useStudioStore((s) => s.refreshAssets);
  const pushToast = useStudioStore((s) => s.pushToast);

  const initial: EditorState = node.editorData || {
    projectTitle: 'MiniMax_H3_长视频成片',
    exportResolution: '1280x720',
    fps: 24,
    clips: [],
    audioTracks: [],
  };

  const [state, setState] = useState<EditorState>(initial);
  const [selectedClipId, setSelectedClipId] = useState<string>(initial.clips[0]?.id || '');
  const [exporting, setExporting] = useState(false);
  const [batchTtsBusy, setBatchTtsBusy] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [timelinePlaying, setTimelinePlaying] = useState(false);
  const [showExportPreview, setShowExportPreview] = useState(false);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioElRefs = useRef<Record<string, HTMLAudioElement | null>>({});

  const commit = (next: EditorState) => {
    setState(next);
    updateNode(node.id, { editorData: next });
  };

  const clipTimeline = useMemo(() => {
    let cursor = 0;
    return state.clips.map((c, idx) => {
      const trimEnd = Math.min(c.duration,c.trimEnd > c.trimStart ? c.trimEnd : c.duration);
      const effectiveDur = Math.max(0, (trimEnd - c.trimStart) / Math.min(2,Math.max(.5,c.speed || 1)));
      const entry = { clip: c, idx, startSec: cursor, endSec: cursor + effectiveDur, trimEnd, effectiveDur };
      cursor += effectiveDur;
      return entry;
    });
  }, [state.clips]);

  const totalDuration = clipTimeline.length ? clipTimeline[clipTimeline.length - 1].endSec : 0;

  const currentTimelineEntry = useMemo(() => {
    if (!clipTimeline.length) return null;
    return (
      clipTimeline.find((e) => playheadSec >= e.startSec && playheadSec < e.endSec) ||
      clipTimeline[clipTimeline.length - 1]
    );
  }, [clipTimeline, playheadSec]);

  const activeClip =
    state.clips.find((c) => c.id === selectedClipId) || currentTimelineEntry?.clip || state.clips[0];

  const activeSubtitleText = useMemo(() => {
    if (state.burnSubtitles === false) return '';
    const hit = (state.subtitles || []).find(
      (s) => s.text.trim() && playheadSec >= s.startSec && playheadSec <= s.endSec
    );
    return hit?.text || '';
  }, [state.subtitles, state.burnSubtitles, playheadSec]);

  // Sync extra A2 voiceover/BGM tracks to master playhead
  const syncAudioTracks = (sec: number, shouldPlay: boolean) => {
    state.audioTracks.forEach((tr) => {
      const el = audioElRefs.current[tr.id];
      if (!el) return;
      el.volume = Math.max(0, Math.min(1, tr.volume ?? 0.6));
      el.muted = Boolean(tr.muted);
      const local = sec - (tr.startTime || 0);
      if (shouldPlay && !tr.muted && local >= 0 && local < (tr.duration || 600)) {
        if (Math.abs(el.currentTime - local) > 0.25) el.currentTime = local;
        if (el.paused) el.play().catch(() => {});
      } else {
        if (!el.paused) el.pause();
      }
    });
  };

  const seekPlayhead = (sec: number, autoPlay?: boolean) => {
    const clamped = Math.max(0, Math.min(totalDuration || 0, sec));
    setShowExportPreview(false);
    setPlayheadSec(clamped);
    const entry =
      clipTimeline.find((e) => clamped >= e.startSec && clamped < e.endSec) ||
      clipTimeline[clipTimeline.length - 1];
    if (entry) {
      setSelectedClipId(entry.clip.id);
      const localT = entry.clip.trimStart + (clamped - entry.startSec) * (entry.clip.speed || 1);
      window.setTimeout(() => {
        const v = previewVideoRef.current;
        if (!v) return;
        v.playbackRate = entry.clip.speed || 1;
        v.muted = Boolean(entry.clip.muteNative);
        v.volume = Math.max(0, Math.min(1, entry.clip.nativeVolume ?? 1));
        v.currentTime = Math.max(0, localT);
        if (autoPlay ?? timelinePlaying) {
          v.play().catch(() => {});
        }
      }, 30);
    }
    syncAudioTracks(clamped, autoPlay ?? timelinePlaying);
  };

  const toggleTimelinePlay = () => {
    if (!clipTimeline.length) return;
    setShowExportPreview(false);
    if (timelinePlaying) {
      setTimelinePlaying(false);
      previewVideoRef.current?.pause();
      syncAudioTracks(playheadSec, false);
    } else {
      const startAt = playheadSec >= totalDuration - 0.08 ? 0 : playheadSec;
      setTimelinePlaying(true);
      seekPlayhead(startAt, true);
    }
  };

  useEffect(() => {
    const entry = currentTimelineEntry;
    const v = previewVideoRef.current;
    if (!entry || !v || showExportPreview) return;
    v.playbackRate = entry.clip.speed || 1;
    v.muted = Boolean(entry.clip.muteNative);
    v.volume = Math.max(0, Math.min(1, entry.clip.nativeVolume ?? 1));
    if (timelinePlaying) {
      const localTarget = entry.clip.trimStart + (playheadSec - entry.startSec) * (entry.clip.speed || 1);
      if (Math.abs(v.currentTime - localTarget) > 0.35) {
        v.currentTime = Math.max(0, localTarget);
      }
      v.play().catch(() => {});
    }
  }, [currentTimelineEntry?.clip.id, timelinePlaying, showExportPreview]);

  useEffect(() => {
    return () => {
      Object.values(audioElRefs.current).forEach((el) => el?.pause());
    };
  }, []);

  const edges=useStudioStore(s=>s.edges);
  const scripts=nodes.filter(n=>n.scriptData?.shots.length);
  const script=sourceScript(nodes,node,edges);
  const shots=script?.scriptData?.shots||[];
  const shotFor=(id?:string)=>shots.find(sh=>sh.id===nodes.find(n=>n.id===id&&n.shotLink?.script===script?.id)?.shotLink?.shot);
  const castNames=[...new Set(shots.flatMap(s=>voiceLines(s).map(v=>v.actor)))];
  const voices=['zh-CN-YunxiNeural','zh-CN-XiaoxiaoNeural','zh-CN-YunyangNeural','zh-CN-XiaoyiNeural','zh-CN-YunjianNeural'];
  const selectVoice=(actor:string)=>state.voices?.[actor]||voices[Math.max(0,castNames.indexOf(actor))%voices.length];
  const scriptLines=()=>{
    let start=0;
    const rows=state.clips.length?state.clips.map(c=>({shot:shotFor(c.sourceNodeId),duration:(c.trimEnd-c.trimStart)/(c.speed||1)})):shots.map(shot=>({shot,duration:shot.duration}));
    return rows.flatMap(({shot,duration})=>{
      const contents=shot?voiceLines(shot):[];
      const time=start;start+=duration;
      return contents.map((v,i)=>({...v,start:time+duration*i/contents.length,end:time+duration*(i+1)/contents.length}));
    });
  };
  const handleBatchTtsFromScript = async () => {
    if(!script&&scripts.length)return pushToast('请先选择配音来源剧本','info');
    const lines=script?scriptLines():(state.subtitles||[]).map(s=>({text:s.text,actor:'旁白',start:s.startSec,end:s.endSec}));
    if(!lines.length)return pushToast('没有可配音的关联对白或字幕','info');
    if((state.subtitles?.length||state.audioTracks.some(t=>t.id.startsWith('story-voice-')))&&!confirm('更新自动配音轨和字幕？手动音轨将保留。'))return;
    const tracks=state.audioTracks.filter(t=>!t.id.startsWith('story-voice-'));
    const subtitles:SubtitleEntry[]=[];
    setBatchTtsBusy(true);
    try{
      for(const [i,line] of lines.entries()){
        const res=await api.generateTtsBatch({lines:[{text:line.text,voice:selectVoice(line.actor)}],fx:'cinema_warm',name:line.actor+' · '+(i+1)});
        const id='story-voice-'+Date.now()+'-'+i;
        tracks.push({id,kind:'voiceover',title:line.actor+' · '+line.text.slice(0,16),url:res.asset.url,startTime:line.start,duration:res.meta.duration,volume:1,muted:false});
        subtitles.push({id,startSec:line.start,endSec:line.start+res.meta.duration,text:line.text});
      }
      commit({...state,burnSubtitles:true,audioTracks:tracks,subtitles});
      await refreshAssets();
      const over=subtitles.filter((s,i)=>s.endSec>lines[i].end+0.1).length;
      pushToast('已生成 '+lines.length+' 句配音，'+over+' 句超出镜头时长，请试听','info');
    }catch(err){pushToast('配音中断，原时间线已保留。'+(err as Error).message,'error')}
    finally{setBatchTtsBusy(false)}
  };

  const [chooseVersion,setChooseVersion]=useState(false);
  const handlePullFromCanvas = (policy?:VersionPolicy) => {
    if(!script&&scripts.length)return pushToast('请选择汇入镜头的剧本','info');
    const videoNodes = script?shots.flatMap(s=>nodes.filter(n=>n.shotLink?.script===script.id&&n.shotLink.shot===s.id&&n.mediaUrl)):nodes.filter(n=>n.kind==='video'&&n.mediaUrl);
    if(script&&!videoNodes.length)return pushToast('当前剧本还没有完成的视频镜头','info');
    const audioNodes = nodes.filter((n) => n.kind === 'audio' && n.audioData?.url&&(!script||edges.some(e=>e.targetId===node.id&&e.sourceId===n.id)));

    let pulledClips: TimelineClip[] = videoNodes.map((vn, i) => {
      const dur = Number((vn.duration || vn.clipDuration || 2.33).toFixed(2));
      return {
        id: `clip-${vn.id}-${Date.now()}-${i}`,
        sourceNodeId: vn.id,
        title: vn.title,
        url: vn.mediaUrl!,
        duration: dur,
        trimStart: 0,
        trimEnd: dur,
        speed: 1.0,
        fadeIn: i === 0 ? 0.3 : 0.15,
        fadeOut: 0.15,
        nativeVolume: 1.0,
        muteNative: false,
      };
    });

    // If canvas has no rendered videos yet, pull individual MiniMax H3 shot assets (excluding compiled exports)
    if (pulledClips.length === 0) {
      const rawShotVideos = assets.filter((a) => a.type === 'video' && a.source !== 'editor-export');
      const fallbackVideos = rawShotVideos.length > 0 ? rawShotVideos : assets.filter((a) => a.type === 'video');
      pulledClips = fallbackVideos.map((a, i) => {
        const dur = Number((a.duration || 2.33).toFixed(2));
        return {
          id: `clip-${a.id}-${Date.now()}-${i}`,
          title: a.name || '素材 ' + (i + 1),
          url: a.url,
          duration: dur,
          trimStart: 0,
          trimEnd: dur,
          speed: 1.0,
          fadeIn: i === 0 ? 0.3 : 0.15,
          fadeOut: 0.15,
          nativeVolume: 1.0,
          muteNative: false,
        };
      });
    }

    const pulledAudio: TimelineAudioTrack[] = audioNodes.map((an, i) => ({
      id: `aud-${an.id}-${i}`,
      kind: 'bgm',
      title: an.audioData?.name || an.title,
      url: an.audioData!.url,
      startTime: 0,
      duration: an.audioData?.duration || 10,
      volume: 0.55,
      muted: false,
    }));

    if (pulledClips.length === 0) {
      pushToast('画布与资产库暂无已生成的视频素材，请先生成或上传视频', 'info');
      return;
    }

    const bySource = new Map(pulledClips.filter(p=>p.sourceNodeId).map(p=>[p.sourceNodeId,p]));
    if(!policy && state.clips.some(c=>{
      const fresh=bySource.get(c.sourceNodeId);
      return fresh && fresh.url!==c.url;
    })){
      setChooseVersion(true);
      return;
    }
    const updated=state.clips.map(c=>{
      const fresh=bySource.get(c.sourceNodeId);
      if(policy!=='replace'||!fresh||fresh.url===c.url)return c;
      const trimStart=c.trimStart<fresh.duration?c.trimStart:0;
      const trimEnd=c.trimEnd>=c.duration||c.trimEnd<=trimStart?fresh.duration:Math.min(c.trimEnd,fresh.duration);
      return {...c,url:fresh.url,title:fresh.title,duration:fresh.duration,trimStart,trimEnd};
    });
    const additions=pulledClips.filter(p=>!updated.some(c=>p.sourceNodeId?
      p.sourceNodeId===c.sourceNodeId&&(policy!=='append'||p.url===c.url):p.url===c.url));
    const audio=pulledAudio.filter(t=>!state.audioTracks.some(x=>x.url===t.url));
    const replaced=updated.filter((c,i)=>c!==state.clips[i]).length;
    if(!replaced&&!additions.length&&!audio.length)return pushToast('已保留当前时间线，没有新增素材','info');
    useStudioStore.getState().pushHistory();
    commit({...state,clips:[...updated,...additions],audioTracks:[...state.audioTracks,...audio]});
    const focus=additions[0]||updated.find((c,i)=>c!==state.clips[i]);
    if(focus)setSelectedClipId(focus.id);
    pushToast('新增 '+additions.length+' 镜，更新 '+replaced+' 段，新增音轨 '+audio.length+' 条','success');
  };

  const moveClip = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= state.clips.length) return;
    const arr = [...state.clips];
    [arr[idx], arr[target]] = [arr[target], arr[idx]];
    commit({ ...state, clips: arr });
  };

  const duplicateClip = (clip: TimelineClip) => {
    const copy: TimelineClip = { ...clip, id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` };
    commit({ ...state, clips: [...state.clips, copy] });
  };

  const updateClip = (id: string, patch: Partial<TimelineClip>) => {
    commit({ ...state, clips: state.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  };

  const handleUploadAudioTrack = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.uploadFile(file);
      const track: TimelineAudioTrack = {
        id: `tr-${Date.now()}`,
        kind: 'bgm',
        title: file.name,
        url: res.asset.url,
        startTime: 0,
        duration: res.asset.duration || 30,
        volume: 0.5,
        muted: false,
      };
      commit({ ...state, audioTracks: [...state.audioTracks, track] });
      pushToast(`已添加外挂音轨「${file.name}」`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
    e.target.value = '';
  };

  const handleExport = async () => {
    if (!state.clips.length) {
      pushToast('请先汇入至少一个视频镜头再导出', 'info');
      return;
    }
    setExporting(true);
    try {
      const [w, h] = state.exportResolution.split('x').map(Number);
      const activeSubs = state.burnSubtitles !== false ? (state.subtitles || []).filter((s) => s.text.trim()) : [];
      const res = await api.exportEditor({
        title: state.projectTitle,
        width: w,
        height: h,
        fps: state.fps,
        clips: state.clips,
        audioTracks: state.audioTracks,
        subtitles: activeSubs,
      });
      commit({ ...state, exportedUrl: res.url, exportedDuration: res.meta.duration });
      setShowExportPreview(true);
      await refreshAssets();
      pushToast(
        `FFmpeg 成片导出成功：${res.meta.duration.toFixed(1)}s (${res.meta.width}×${res.meta.height})${activeSubs.length ? ` · 已烧录 ${activeSubs.length} 条字幕` : ''}`,
        'success'
      );
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleImportSubtitlesFromScript = () => {
    const imported=scriptLines().map((line,i)=>({id:'sub-'+Date.now()+'-'+i,startSec:line.start,endSec:line.end,text:line.text}));
    if(!imported.length)return pushToast('未找到当前镜头的对白，请先关联剧本或汇入成片','info');
    if(state.subtitles?.length&&!confirm('替换现有字幕？'))return;
    commit({...state,burnSubtitles:true,subtitles:imported});
    pushToast('已按镜头导入 '+imported.length+' 句对白','success');
  };

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm" onMouseDown={onClose}>
      {chooseVersion&&<div className="absolute inset-0 z-50 grid place-items-center bg-black/60"
        onMouseDown={e=>{e.stopPropagation();setChooseVersion(false)}}
        onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape')setChooseVersion(false)}}>
        <div role="dialog" aria-modal="true" onMouseDown={e=>e.stopPropagation()}
          className="grid gap-3 w-[410px] bg-[#1e1e21] border border-white/10 rounded-2xl p-5 text-sm">
          <strong>时间线中已有其他版本</strong>
          <VersionChoices choose={policy=>{setChooseVersion(false);handlePullFromCanvas(policy)}}/>
          <button autoFocus className="text-zinc-400" onClick={()=>setChooseVersion(false)}>取消</button>
        </div>
      </div>}
      <input ref={audioInputRef} type="file" accept="audio/*" className="hidden" onChange={handleUploadAudioTrack} />
      <div
        className="flex h-[86vh] w-full max-w-[1180px] flex-col rounded-[20px] libtv-glass overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-5 py-3">
          <div className="flex items-center gap-3">
            <Scissors className="h-4 w-4 text-sky-400 shrink-0" />
            <input
              value={state.projectTitle}
              onChange={(e) => commit({ ...state, projectTitle: e.target.value })}
              className="w-56 rounded-lg bg-white/[0.06] px-3 py-1 text-[13px] font-medium text-white outline-none select-text"
            />
            <span className="shrink-0 rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[11.5px] tabular-nums text-sky-300">
              总时长 {formatTime(totalDuration)} · {state.clips.length} 镜头
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!!scripts.length&&<select aria-label="剪辑来源剧本" className="max-w-36 bg-zinc-800 p-2 text-xs rounded-xl" value={script?.id||''} onChange={e=>updateNode(node.id,{scriptOwner:e.target.value})}>
              <option disabled value="">请选择剧本</option>{scripts.map(s=><option key={s.id} value={s.id}>{s.title}</option>)}
            </select>}
            <select
              value={state.exportResolution}
              onChange={(e) => commit({ ...state, exportResolution: e.target.value as EditorState['exportResolution'] })}
              className="rounded-xl border border-white/[0.08] bg-[#222225] px-2.5 py-1.5 text-[12px] text-zinc-200 outline-none"
            >
              <option value="960x544">960×544 (H3 快速)</option>
              <option value="1280x720">1280×720 (720P 标准)</option>
              <option value="1920x1080">1920×1080 (1080P 全高清)</option>
              <option value="720x1280">720×1280 (9:16 抖音竖屏)</option>
            </select>
            <button
              type="button"
              onClick={()=>handlePullFromCanvas()}
              className="flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-[12px] text-zinc-200 hover:bg-white/[0.12]"
            >
              <RefreshCw className="h-3.5 w-3.5" /> 一键汇总画布镜头
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={handleExport}
              className="flex items-center gap-1.5 rounded-xl bg-zinc-100 px-4 py-1.5 text-[12px] font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
            >
              {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              <span>{exporting ? 'FFmpeg 合成中…' : '导出完整 MP4'}</span>
            </button>
            <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Upper Preview + Clip Inspector */}
        <div className="grid h-[45%] grid-cols-12 border-b border-white/[0.08]">
          <div className="col-span-8 flex flex-col items-center justify-between bg-[#0d0d0f] p-3.5">
            {/* Hidden synced A2 audio elements for real continuous multi-track playback */}
            <div className="hidden">
              {state.audioTracks.map((tr) => (
                <audio
                  key={tr.id}
                  ref={(el) => {
                    audioElRefs.current[tr.id] = el;
                  }}
                  src={tr.url}
                  preload="auto"
                />
              ))}
            </div>

            {showExportPreview && state.exportedUrl ? (
              <div className="relative flex flex-1 w-full flex-col items-center justify-center">
                <video src={state.exportedUrl} controls preload="auto" className="max-h-[235px] rounded-xl border border-emerald-400/30 bg-black" />
                <div className="mt-2 flex items-center gap-3 text-[11.5px]">
                  <span className="text-emerald-400">成片已导出 ({state.exportedDuration?.toFixed(1)}s)</span>
                  <a href={state.exportedUrl} download className="text-sky-400 underline hover:text-sky-300">
                    下载 MP4 文件
                  </a>
                  <button
                    type="button"
                    onClick={() => setShowExportPreview(false)}
                    className="rounded bg-white/10 px-2 py-0.5 text-zinc-200 hover:bg-white/20"
                  >
                    返回时间线连播
                  </button>
                </div>
              </div>
            ) : currentTimelineEntry ? (
              <div className="relative flex flex-1 w-full flex-col items-center justify-center overflow-hidden">
                <div className="relative max-h-[235px] flex items-center justify-center rounded-xl overflow-hidden bg-black">
                  <video
                    ref={previewVideoRef}
                    key={currentTimelineEntry.clip.id}
                    src={currentTimelineEntry.clip.url}
                    playsInline
                    preload="auto"
                    onTimeUpdate={(e) => {
                      if (!timelinePlaying) return;
                      const v = e.currentTarget;
                      const localT = v.currentTime;
                      const speed = currentTimelineEntry.clip.speed || 1;
                      const nextGlobal = currentTimelineEntry.startSec + Math.max(0, localT - currentTimelineEntry.clip.trimStart) / speed;
                      if (localT >= currentTimelineEntry.trimEnd - 0.05) {
                        const nextEntry = clipTimeline[currentTimelineEntry.idx + 1];
                        if (nextEntry) {
                          seekPlayhead(nextEntry.startSec + 0.01, true);
                        } else {
                          v.pause();
                          setTimelinePlaying(false);
                          setPlayheadSec(totalDuration);
                          syncAudioTracks(totalDuration, false);
                        }
                      } else {
                        setPlayheadSec(Math.min(totalDuration, nextGlobal));
                        syncAudioTracks(nextGlobal, true);
                      }
                    }}
                    onEnded={() => {
                      if (!timelinePlaying) return;
                      const nextEntry = clipTimeline[currentTimelineEntry.idx + 1];
                      if (nextEntry) seekPlayhead(nextEntry.startSec + 0.01, true);
                      else {
                        setTimelinePlaying(false);
                        syncAudioTracks(totalDuration, false);
                      }
                    }}
                    className="max-h-[235px] rounded-xl bg-black"
                  />
                  {/* Live WYSIWYG Chinese Cinema Subtitle Overlay */}
                  {activeSubtitleText && (
                    <div
                      className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 max-w-[90%] rounded px-2.5 py-0.5 text-center text-[14px] font-semibold text-white"
                      style={{
                        fontFamily: '"Microsoft YaHei", sans-serif',
                        textShadow: '0 2px 4px #000, 0 0 2px #000, 1px 1px 0 #000, -1px -1px 0 #000',
                      }}
                    >
                      {activeSubtitleText}
                    </div>
                  )}
                  <div className="pointer-events-none absolute top-2 left-2 rounded bg-black/70 px-2 py-0.5 text-[10px] text-sky-300 backdrop-blur">
                    #{currentTimelineEntry.idx + 1}/{clipTimeline.length} · {currentTimelineEntry.clip.title}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center text-center text-[13px] text-zinc-500">
                <Film className="mx-auto mb-2 h-8 w-8 text-zinc-700" />
                先在画布生成或导入视频，再点「一键汇总画布镜头」
              </div>
            )}

            {/* Continuous Multi-Clip Global Playhead Scrubber */}
            {clipTimeline.length > 0 && (
              <div className="mt-2.5 flex w-full items-center gap-2.5 rounded-xl border border-white/[0.07] bg-[#16161a] px-3 py-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => seekPlayhead(0, false)}
                  title="回到片头"
                  className="text-zinc-400 hover:text-white"
                >
                  <SkipBack className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={toggleTimelinePlay}
                  title={timelinePlaying ? '暂停全片连播' : '无缝连续播放全部镜头+配音+实时字幕'}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-zinc-950 hover:bg-zinc-200"
                >
                  {timelinePlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 translate-x-[0.5px]" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.1, totalDuration)}
                  step={0.05}
                  value={Math.min(playheadSec, totalDuration)}
                  onChange={(e) => seekPlayhead(Number(e.target.value), false)}
                  className="flex-1 accent-sky-400 cursor-pointer"
                />
                <span className="shrink-0 font-mono tabular-nums text-zinc-300">
                  {playheadSec.toFixed(1)}s / {totalDuration.toFixed(1)}s
                </span>
                {state.exportedUrl && !showExportPreview && (
                  <button
                    type="button"
                    onClick={() => setShowExportPreview(true)}
                    className="shrink-0 rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10.5px] text-emerald-300 hover:bg-emerald-500/30"
                  >
                    看成片
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Selected clip inspector */}
          <div className="col-span-4 overflow-y-auto border-l border-white/[0.07] bg-[#18181A] p-4 text-[12px]">
            {activeClip ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-medium text-white" title={activeClip.title}>
                    {activeClip.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => duplicateClip(activeClip)}
                    title="复制该镜头到时间线末尾"
                    className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-white/[0.08] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.15] hover:text-white"
                  >
                    <Copy className="h-3 w-3 shrink-0" /> 复制片段
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-[11px] text-zinc-400">入点裁剪 (s)</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      max={activeClip.duration}
                      value={Number(activeClip.trimStart.toFixed(2))}
                      onChange={(e) => updateClip(activeClip.id, { trimStart: Number(Number(e.target.value).toFixed(2)) })}
                      className="mt-1 w-full rounded-lg bg-white/[0.06] px-2 py-1 text-zinc-100 outline-none select-text"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-zinc-400">出点裁剪 (s)</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0.5}
                      max={activeClip.duration}
                      value={Number(activeClip.trimEnd.toFixed(2))}
                      onChange={(e) => updateClip(activeClip.id, { trimEnd: Number(Number(e.target.value).toFixed(2)) })}
                      className="mt-1 w-full rounded-lg bg-white/[0.06] px-2 py-1 text-zinc-100 outline-none select-text"
                    />
                  </label>
                </div>

<AdvancedOptions area="timeline-clip" label="片段" summary={`淡入 ${activeClip.fadeIn || 0}s · 淡出 ${activeClip.fadeOut || 0}s · ${activeClip.speed || 1}×`}>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-[11px] text-zinc-400">淡入转场 (s)</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      max={2}
                      value={activeClip.fadeIn}
                      onChange={(e) => updateClip(activeClip.id, { fadeIn: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg bg-white/[0.06] px-2 py-1 text-zinc-100 outline-none select-text"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-zinc-400">淡出转场 (s)</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      max={2}
                      value={activeClip.fadeOut}
                      onChange={(e) => updateClip(activeClip.id, { fadeOut: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg bg-white/[0.06] px-2 py-1 text-zinc-100 outline-none select-text"
                    />
                  </label>
                </div>

                <label className="block">
                  <div className="flex justify-between text-[11px] text-zinc-400">
                    <span>变速倍率</span>
                    <span>{activeClip.speed.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={activeClip.speed}
                    onChange={(e) => updateClip(activeClip.id, { speed: Number(e.target.value) })}
                    className="w-full accent-sky-400"
                  />
                </label>
</AdvancedOptions>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-zinc-400">原片音量</span>
                  <button
                    type="button"
                    onClick={() => updateClip(activeClip.id, { muteNative: !activeClip.muteNative })}
                    className="rounded-lg bg-white/[0.06] px-2 py-1 text-[11px] text-zinc-300"
                  >
                    {activeClip.muteNative ? <VolumeX className="inline h-3.5 w-3.5 text-rose-400" /> : <Volume2 className="inline h-3.5 w-3.5 text-sky-400" />}
                  </button>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={activeClip.nativeVolume}
                  onChange={(e) => updateClip(activeClip.id, { nativeVolume: Number(e.target.value) })}
                  className="w-full accent-emerald-400"
                />
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-zinc-500">选择时间线上的片段调节裁切与转场</div>
            )}
          </div>
        </div>

        {/* Lower Synchronized Multi-Track Timeline */}
        <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto bg-[#131315] p-4">
          {/* Synchronized V1 Video + A1 Native 32kHz Stereo Audio Container (Locked horizontal scroll!) */}
          <div className="rounded-xl border border-white/[0.07] bg-[#19191B] p-3">
            <div className="mb-2 flex items-center justify-between text-[11px] text-zinc-400">
              <div className="flex items-center gap-3">
                <span className="font-medium text-sky-300">V1 视频轨</span>
                <span className="text-zinc-600">+</span>
                <span className="font-medium text-emerald-300">A1 原片声音（与视频同步）</span>
              </div>
              <span>点击片段预览/调参</span>
            </div>

            <div className="overflow-x-auto pb-1.5">
              {state.clips.length === 0 ? (
                <div className="w-full py-6 text-center text-[12px] text-zinc-500">暂无视频片段，点击右上角「一键汇总画布镜头」快速入轨</div>
              ) : (
                <div className="inline-flex min-w-full flex-col gap-2">
                  {/* Timecode Ruler */}
                  <div className="flex items-center gap-2 border-b border-white/[0.06] pb-1 text-[10px] tabular-nums text-zinc-500">
                    {state.clips.map((c, idx) => {
                      const prevSec = state.clips
                        .slice(0, idx)
                        .reduce((acc, x) => acc + Math.max(0.4, (x.trimEnd - x.trimStart) / (x.speed || 1)), 0);
                      return (
                        <div key={`tc-${c.id}`} className="w-[186px] shrink-0 px-1">
                          {formatTime(prevSec)}
                        </div>
                      );
                    })}
                  </div>

                  {/* Track V1 Row */}
                  <div className="flex items-center gap-2">
                    {state.clips.map((c, idx) => (
                      <div
                        key={c.id}
                        onClick={() => {
                          setSelectedClipId(c.id);
                          const ent = clipTimeline[idx];
                          if (ent) seekPlayhead(ent.startSec, false);
                        }}
                        className={`flex w-[186px] shrink-0 cursor-pointer flex-col justify-between rounded-xl border p-2 transition-all ${
                          selectedClipId === c.id
                            ? 'border-sky-400/80 bg-sky-500/[0.18] text-white'
                            : 'border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:border-white/[0.2]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 text-[11px] font-medium">
                          <span className="truncate">#{idx + 1} {c.title}</span>
                          <span className="shrink-0 text-[10px] tabular-nums text-zinc-400">
                            {(c.trimEnd - c.trimStart).toFixed(1)}s
                          </span>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-zinc-400">
                          <div className="flex gap-1">
                            <button type="button" onClick={(e) => { e.stopPropagation(); moveClip(idx, -1); }} className="rounded bg-black/40 p-1 hover:text-white">
                              <ArrowLeft className="h-3 w-3" />
                            </button>
                            <button type="button" onClick={(e) => { e.stopPropagation(); moveClip(idx, 1); }} className="rounded bg-black/40 p-1 hover:text-white">
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              commit({ ...state, clips: state.clips.filter((x) => x.id !== c.id) });
                            }}
                            className="rounded p-1 hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Track A1 Row (Locked 1:1 width with V1!) */}
                  <div className="flex items-center gap-2">
                    {state.clips.map((c) => (
                      <div
                        key={`na-${c.id}`}
                        className={`flex h-7 w-[186px] shrink-0 items-center justify-between rounded-lg px-2.5 text-[10.5px] ${
                          c.muteNative
                            ? 'bg-zinc-800/50 text-zinc-500 line-through'
                            : 'bg-emerald-500/15 border border-emerald-400/25 text-emerald-200'
                        }`}
                      >
                        <span>原片声音</span>
                        <span className="tabular-nums">{Math.round(c.nativeVolume * 100)}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* External Voiceover / SFX / BGM Track A2 */}
          <div className="rounded-xl border border-white/[0.06] bg-[#18181A] px-3 py-2.5">
            <div className="mb-2 flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5 text-violet-300">
                <Music className="h-3.5 w-3.5" /> A2 外挂配音 / 音效 / BGM 混音轨
              </span>
              <button
                type="button"
                onClick={() => audioInputRef.current?.click()}
                className="flex items-center gap-1 rounded-lg bg-white/[0.07] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.14]"
              >
                <Upload className="h-3 w-3" /> 上传外挂音频
              </button>
            </div>
            <div className="space-y-1.5">
              {state.audioTracks.map((tr) => (
                <div key={tr.id} className="flex items-center justify-between rounded-lg border border-violet-400/25 bg-violet-500/[0.12] px-3 py-1.5 text-[11.5px] text-violet-100">
                  <span className="truncate max-w-[240px]">{tr.title}</span>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-1 text-[11px] text-zinc-300">
                      起点(s)
                      <input
                        type="number"
                        min={0}
                        step={0.5}
                        value={tr.startTime}
                        onChange={(e) =>
                          commit({
                            ...state,
                            audioTracks: state.audioTracks.map((x) => (x.id === tr.id ? { ...x, startTime: Number(e.target.value) } : x)),
                          })
                        }
                        className="w-14 rounded bg-black/40 px-1.5 py-0.5 text-white outline-none select-text"
                      />
                    </label>
                    <label className="flex items-center gap-1 text-[11px] text-zinc-300">
                      音量
                      <input
                        type="range"
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={tr.volume}
                        onChange={(e) =>
                          commit({
                            ...state,
                            audioTracks: state.audioTracks.map((x) => (x.id === tr.id ? { ...x, volume: Number(e.target.value) } : x)),
                          })
                        }
                        className="w-20 accent-violet-400"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => commit({ ...state, audioTracks: state.audioTracks.filter((x) => x.id !== tr.id) })}
                      className="text-zinc-400 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              {state.audioTracks.length === 0 && (
                <div className="py-2 text-center text-[11.5px] text-zinc-600">可上传配音、音效或背景音乐，导出时与 H3 原生音轨自动混音</div>
              )}
            </div>
          </div>

          {/* SRT Chinese Subtitle Burn-In Track T1 */}
          <div className="rounded-xl border border-white/[0.06] bg-[#18181A] px-3 py-2.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2.5">
                <span className="flex items-center gap-1.5 text-amber-300">
                  <Subtitles className="h-3.5 w-3.5" /> T1 中文字幕
                </span>
                <label className="flex cursor-pointer items-center gap-1 text-zinc-300">
                  <input
                    type="checkbox"
                    checked={state.burnSubtitles !== false}
                    onChange={(e) => commit({ ...state, burnSubtitles: e.target.checked })}
                    className="accent-amber-400"
                  />
                  <span>导出烧录</span>
                </label>
              </div>
              {!!castNames.length&&<details className="my-2 text-xs text-zinc-300"><summary className="cursor-pointer">角色配音 · {castNames.length} 个声部</summary>
                {castNames.map(name=><label className="flex justify-between py-1" key={name}>{name}<select className="bg-zinc-800" value={selectVoice(name)} onChange={e=>commit({...state,voices:{...state.voices,[name]:e.target.value}})}>{voices.map((v,i)=><option key={v} value={v}>{['云希','晓晓','云扬','晓伊','云健'][i]}</option>)}</select></label>)}
              </details>}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={batchTtsBusy}
                  onClick={handleBatchTtsFromScript}
                  title="自动读取剧本分镜台词或现有字幕，一键批量合成 32kHz 神经旁白并毫秒对齐时间轴"
                  className="flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-45"
                >
                  {batchTtsBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Mic className="h-3 w-3" />}
                  {batchTtsBusy ? '批量配音对齐中…' : '一键批量配音+对齐字幕'}
                </button>
                <button
                  type="button"
                  onClick={handleImportSubtitlesFromScript}
                  className="flex items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 py-1 text-[11px] text-amber-200 hover:bg-amber-500/25"
                >
                  <Sparkles className="h-3 w-3" /> 从脚本导入对白
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const lastEnd = (state.subtitles || []).reduce((m, s) => Math.max(m, s.endSec), 0);
                    const next: SubtitleEntry = {
                      id: `sub-${Date.now()}`,
                      startSec: Number((lastEnd + 0.1).toFixed(1)),
                      endSec: Number((lastEnd + 2.6).toFixed(1)),
                      text: '',
                    };
                    commit({ ...state, burnSubtitles: true, subtitles: [...(state.subtitles || []), next] });
                  }}
                  className="flex items-center gap-1 rounded-lg bg-white/[0.07] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.14]"
                >
                  <Plus className="h-3 w-3" /> 添加字幕
                </button>
              </div>
            </div>
            <div className="space-y-1.5">
              {(state.subtitles || []).map((sub) => (
                <div key={sub.id} className="flex items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-500/[0.06] px-2.5 py-1.5 text-[11.5px]">
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={sub.startSec}
                    onChange={(e) =>
                      commit({
                        ...state,
                        subtitles: (state.subtitles || []).map((x) =>
                          x.id === sub.id ? { ...x, startSec: Number(e.target.value) } : x
                        ),
                      })
                    }
                    className="w-14 rounded bg-black/40 px-1.5 py-0.5 text-center text-zinc-100 outline-none select-text"
                    title="开始秒数"
                  />
                  <span className="text-zinc-500">→</span>
                  <input
                    type="number"
                    min={0.1}
                    step={0.1}
                    value={sub.endSec}
                    onChange={(e) =>
                      commit({
                        ...state,
                        subtitles: (state.subtitles || []).map((x) =>
                          x.id === sub.id ? { ...x, endSec: Number(e.target.value) } : x
                        ),
                      })
                    }
                    className="w-14 rounded bg-black/40 px-1.5 py-0.5 text-center text-zinc-100 outline-none select-text"
                    title="结束秒数"
                  />
                  <input
                    value={sub.text}
                    onChange={(e) =>
                      commit({
                        ...state,
                        subtitles: (state.subtitles || []).map((x) =>
                          x.id === sub.id ? { ...x, text: e.target.value } : x
                        ),
                      })
                    }
                    placeholder="输入字幕文本..."
                    className="flex-1 rounded bg-black/35 px-2.5 py-0.5 text-zinc-100 placeholder-zinc-500 outline-none select-text"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      commit({ ...state, subtitles: (state.subtitles || []).filter((x) => x.id !== sub.id) })
                    }
                    className="text-zinc-400 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {(state.subtitles || []).length === 0 && (
                <div className="py-1.5 text-center text-[11px] text-zinc-600">
                  支持一键从「脚本生成器」导入台词或手动添加，FFmpeg 导出 MP4 时直接硬烧录中文字幕
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

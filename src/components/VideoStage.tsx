import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  ConfidenceLevel,
  DissectionRecord,
  FrameThumbnailMap,
  ShotColourStats,
} from '../types/dissection';
import {
  formatOffsetMs,
  formatTimecode,
  formatTransitionLabel,
  getRecordSourceLabel,
} from '../utils/format';

interface YTPlayerInstance {
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  playVideo: () => void;
  pauseVideo: () => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  setPlaybackRate: (rate: number) => void;
  destroy: () => void;
}

let ytApiPromise: Promise<void> | null = null;
function loadYouTubeIframeApi(): Promise<void> {
  if ((window as unknown as { YT?: { Player?: unknown } }).YT?.Player) {
    return Promise.resolve();
  }
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    const win = window as unknown as { onYouTubeIframeAPIReady?: () => void };
    const prev = win.onYouTubeIframeAPIReady;
    win.onYouTubeIframeAPIReady = () => {
      if (prev) prev();
      resolve();
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    document.head.appendChild(script);
  });
  return ytApiPromise;
}

export interface UnifiedCutItem {
  index: number;
  timestampSec: number;
  endSec: number;
  offsetMs: number | null;
  barOffsetMs: number | null;
  nearestBeatSec: number | null;
  onBeat: boolean | null;
  actionPeakSec: number | null;
  actionPeakOffsetMs: number | null;
  actionPeakBarOffsetMs: number | null;
  actionPeakOnBeat: boolean | null;
  actionPeakLyric?: string | null;
  diffScore: number | null;
  source: 'measured' | 'ai';
  confidence?: ConfidenceLevel;
  colour?: ShotColourStats | null;
  shotType?: string;
  angle?: string;
  cameraMovement?: string;
  action?: string;
  bodyInFrame?: string;
  depthOfField?: string;
  lightingSetup?: string;
  composition?: string;
  transition?: string;
  transitionWhy?: string;
  visualDescription?: string;
  audioTrigger?: string;
}

interface VideoStageProps {
  record: DissectionRecord;
  cuts: UnifiedCutItem[];
  localObjectUrl: string | null;
  currentTime: number;
  onTimeUpdate: (time: number) => void;
  seekRequest: { time: number; seq: number; autoplay?: boolean } | null;
  activeCut: UnifiedCutItem | null;
  thumbnails: FrameThumbnailMap;
  onSelectCut: (cut: UnifiedCutItem, autoplay?: boolean) => void;
  onDurationResolved?: (duration: number) => void;
}

const SPEEDS = [0.5, 0.75, 1, 1.25];

export function VideoStage({
  record,
  cuts,
  localObjectUrl,
  currentTime,
  onTimeUpdate,
  seekRequest,
  activeCut,
  thumbnails,
  onSelectCut,
  onDurationResolved,
}: VideoStageProps) {
  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loopActiveCut, setLoopActiveCut] = useState(false);
  const [playerReady, setPlayerReady] = useState(false);

  const isLocalAudioOnly =
    record.sourceType === 'upload' && Boolean(record.mimeType?.startsWith('audio/'));

  const loopCutRef = useRef<UnifiedCutItem | null>(null);
  const loopEnabledRef = useRef(false);
  loopCutRef.current = activeCut;
  loopEnabledRef.current = loopActiveCut;

  useEffect(() => {
    if (record.sourceType !== 'youtube' || !record.videoId) return;
    let cancelled = false;
    setPlayerReady(false);

    loadYouTubeIframeApi().then(() => {
      const YT = (window as unknown as {
        YT?: {
          Player: new (
            el: HTMLElement | string,
            opts: Record<string, unknown>
          ) => YTPlayerInstance;
        };
      }).YT;
      if (cancelled || !ytContainerRef.current || !YT?.Player) return;
      ytContainerRef.current.innerHTML = '';
      const mount = document.createElement('div');
      ytContainerRef.current.appendChild(mount);

      const player = new YT.Player(mount, {
        videoId: record.videoId,
        width: '100%',
        height: '100%',
        playerVars: { rel: 0, modestbranding: 1, playsinline: 1 },
        events: {
          onReady: (e: { target: YTPlayerInstance }) => {
            if (cancelled) return;
            ytPlayerRef.current = e.target;
            setPlayerReady(true);
            const dur = e.target.getDuration?.();
            if (dur && dur > 0 && onDurationResolved) onDurationResolved(dur);
          },
          onStateChange: (e: { data: number }) => {
            if (!cancelled) setIsPlaying(e.data === 1);
          },
        },
      });
      ytPlayerRef.current = player;
    });

    return () => {
      cancelled = true;
      try {
        ytPlayerRef.current?.destroy();
      } catch {
        // Ignore teardown
      }
      ytPlayerRef.current = null;
    };
  }, [record.sourceType, record.videoId]);

  useEffect(() => {
    if (record.sourceType !== 'youtube') return;
    let rafId = 0;
    let lastPush = 0;

    const tick = (now: number) => {
      const player = ytPlayerRef.current;
      if (player && typeof player.getCurrentTime === 'function') {
        const t = player.getCurrentTime();
        if (Number.isFinite(t)) {
          if (
            loopEnabledRef.current &&
            loopCutRef.current &&
            t >= loopCutRef.current.endSec - 0.04 &&
            isPlaying
          ) {
            player.seekTo(loopCutRef.current.timestampSec, true);
            onTimeUpdate(loopCutRef.current.timestampSec);
          } else if (now - lastPush > 50) {
            onTimeUpdate(t);
            lastPush = now;
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [record.sourceType, isPlaying, onTimeUpdate]);

  useEffect(() => {
    if (!seekRequest) return;
    const t = Math.max(0, seekRequest.time);
    if (record.sourceType === 'youtube' && ytPlayerRef.current && playerReady) {
      ytPlayerRef.current.seekTo(t, true);
      if (seekRequest.autoplay) ytPlayerRef.current.playVideo();
      onTimeUpdate(t);
      return;
    }
    const media = isLocalAudioOnly ? audioElRef.current : videoElRef.current;
    if (media) {
      media.currentTime = t;
      if (seekRequest.autoplay) media.play().catch(() => undefined);
      onTimeUpdate(t);
    }
  }, [seekRequest, record.sourceType, playerReady, isLocalAudioOnly, onTimeUpdate]);

  const handleTogglePlay = () => {
    if (record.sourceType === 'youtube' && ytPlayerRef.current && playerReady) {
      if (isPlaying) ytPlayerRef.current.pauseVideo();
      else ytPlayerRef.current.playVideo();
      return;
    }
    const media = isLocalAudioOnly ? audioElRef.current : videoElRef.current;
    if (!media) return;
    if (media.paused) media.play().catch(() => undefined);
    else media.pause();
  };

  const handleToggleMute = () => {
    if (record.sourceType === 'youtube' && ytPlayerRef.current && playerReady) {
      if (ytPlayerRef.current.isMuted()) {
        ytPlayerRef.current.unMute();
        setIsMuted(false);
      } else {
        ytPlayerRef.current.mute();
        setIsMuted(true);
      }
      return;
    }
    const media = isLocalAudioOnly ? audioElRef.current : videoElRef.current;
    if (!media) return;
    media.muted = !media.muted;
    setIsMuted(media.muted);
  };

  const handleSpeedChange = (rate: number) => {
    setPlaybackRate(rate);
    if (record.sourceType === 'youtube' && ytPlayerRef.current && playerReady) {
      ytPlayerRef.current.setPlaybackRate(rate);
      return;
    }
    const media = isLocalAudioOnly ? audioElRef.current : videoElRef.current;
    if (media) media.playbackRate = rate;
  };

  const activeIdx = activeCut ? cuts.findIndex((c) => c.index === activeCut.index) : -1;
  const jumpRelativeCut = (delta: number) => {
    if (!cuts.length) return;
    const nextIdx = activeIdx === -1 ? 0 : Math.max(0, Math.min(cuts.length - 1, activeIdx + delta));
    onSelectCut(cuts[nextIdx], true);
  };

  const handleLocalTimeUpdate = (el: HTMLMediaElement) => {
    const t = el.currentTime;
    if (
      loopEnabledRef.current &&
      loopCutRef.current &&
      t >= loopCutRef.current.endSec - 0.03 &&
      !el.paused
    ) {
      el.currentTime = loopCutRef.current.timestampSec;
      onTimeUpdate(loopCutRef.current.timestampSec);
      return;
    }
    onTimeUpdate(t);
  };

  const canPlaySource =
    (record.sourceType === 'youtube' && Boolean(record.videoId)) || Boolean(localObjectUrl);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
      <div className="lg:col-span-8 flex flex-col bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden">
        <div className="relative aspect-video w-full bg-[#07090D]">
          {record.sourceType === 'youtube' && record.videoId ? (
            <div ref={ytContainerRef} className="w-full h-full" />
          ) : localObjectUrl && !isLocalAudioOnly ? (
            <video
              ref={videoElRef}
              src={localObjectUrl}
              className="w-full h-full object-contain bg-black"
              playsInline
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => setIsPlaying(false)}
              onTimeUpdate={(e) => handleLocalTimeUpdate(e.currentTarget)}
              onLoadedMetadata={(e) => {
                if (e.currentTarget.duration && onDurationResolved) {
                  onDurationResolved(e.currentTarget.duration);
                }
              }}
            />
          ) : localObjectUrl && isLocalAudioOnly ? (
            <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center">
              <div className="text-sm text-[#94A3B8] mb-2">Audio Track Loaded</div>
              <div className="font-display text-2xl text-white font-semibold max-w-md truncate">
                {record.fileName || record.title}
              </div>
              <div className="mt-2 font-mono tabular-nums text-xs text-amber-400">
                {formatTimecode(currentTime)} / {formatTimecode(record.durationSec)}
              </div>
              <audio
                ref={audioElRef}
                src={localObjectUrl}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => setIsPlaying(false)}
                onTimeUpdate={(e) => handleLocalTimeUpdate(e.currentTarget)}
              />
            </div>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center">
              <p className="text-sm text-[#94A3B8] max-w-md leading-relaxed">
                This local dissection was loaded from browser history. Re-upload the video file to enable live playback sync while keeping all measured numbers and AI descriptions visible below.
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-white/[0.07] bg-[#0F1218]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTogglePlay}
              disabled={!canPlaySource}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-amber-500 text-[#0B0D11] hover:bg-amber-400 disabled:opacity-40 transition-colors cursor-pointer"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>
            <button
              type="button"
              onClick={() => jumpRelativeCut(-1)}
              disabled={!cuts.length}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-white/[0.05] text-[#CBD5E1] hover:bg-white/[0.1] disabled:opacity-40 transition-colors cursor-pointer"
              aria-label="Previous cut"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => jumpRelativeCut(1)}
              disabled={!cuts.length}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-white/[0.05] text-[#CBD5E1] hover:bg-white/[0.1] disabled:opacity-40 transition-colors cursor-pointer"
              aria-label="Next cut"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => activeCut && onSelectCut(activeCut, true)}
              disabled={!activeCut || !canPlaySource}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-white/[0.05] text-[#CBD5E1] hover:bg-white/[0.1] disabled:opacity-40 transition-colors cursor-pointer"
              aria-label="Replay current cut"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setLoopActiveCut((v) => !v)}
              disabled={!activeCut || !canPlaySource}
              className={`inline-flex items-center gap-1.5 px-3 h-9 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-40 ${
                loopActiveCut
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'bg-white/[0.05] text-[#CBD5E1] hover:bg-white/[0.1] border border-transparent'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
              Loop Cut
            </button>
            <button
              type="button"
              onClick={handleToggleMute}
              disabled={!canPlaySource}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-white/[0.05] text-[#CBD5E1] hover:bg-white/[0.1] disabled:opacity-40 transition-colors cursor-pointer"
              aria-label={isMuted ? 'Unmute' : 'Mute'}
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>

          <div className="flex items-center gap-4">
            <div className="font-mono tabular-nums text-sm text-[#E8ECF2] whitespace-nowrap">
              <span>{formatTimecode(currentTime)}</span>
              <span className="text-[#64748B] mx-1.5">/</span>
              <span className="text-[#94A3B8]">{formatTimecode(record.durationSec)}</span>
            </div>

            <div className="hidden sm:flex items-center gap-1 bg-[#0B0D11] p-0.5 rounded-lg border border-white/[0.06]">
              {SPEEDS.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => handleSpeedChange(rate)}
                  className={`px-2 py-1 text-xs font-mono tabular-nums rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    playbackRate === rate
                      ? 'bg-white/[0.12] text-white'
                      : 'text-[#8B95A7] hover:text-white'
                  }`}
                >
                  {rate}x
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Live Shot Inspector */}
      <div className="lg:col-span-4 flex flex-col justify-between bg-[#12151C] border border-white/[0.08] rounded-xl p-5">
        <div>
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.07]">
            <h2 className="text-sm font-medium text-[#E8ECF2]">Active Cut Inspector</h2>
            {activeCut && (
              <span className="font-mono tabular-nums text-xs text-amber-400">
                #{String(activeCut.index).padStart(2, '0')} / {cuts.length}
              </span>
            )}
          </div>

          {activeCut ? (
            <div className="mt-4 space-y-4">
              {thumbnails[activeCut.index] && (
                <div className="aspect-video w-full rounded-lg overflow-hidden bg-black border border-white/[0.08]">
                  <img
                    src={thumbnails[activeCut.index]}
                    alt={`Cut ${activeCut.index} frame`}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                </div>
              )}

              {activeCut.colour && activeCut.colour.palette.length > 0 && (
                <div className="space-y-1">
                  <div className="flex h-4 rounded overflow-hidden border border-white/[0.1]">
                    {activeCut.colour.palette.map((hex, i) => (
                      <div
                        key={i}
                        className="flex-1"
                        style={{ backgroundColor: hex }}
                        title={hex}
                      />
                    ))}
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#788296]">
                    <span>
                      B{activeCut.colour.brightness} · C{activeCut.colour.contrast} · S{activeCut.colour.saturation}
                    </span>
                    <span>
                      {activeCut.colour.warmCool > 10
                        ? `Warm +${activeCut.colour.warmCool}`
                        : activeCut.colour.warmCool < -10
                        ? `Cool ${activeCut.colour.warmCool}`
                        : 'Neutral'}
                    </span>
                  </div>
                </div>
              )}

              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#94A3B8]">
                  <span className="font-mono tabular-nums text-[#E8ECF2]">
                    {formatTimecode(activeCut.timestampSec)} – {formatTimecode(activeCut.endSec)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {Math.max(0, activeCut.endSec - activeCut.timestampSec).toFixed(2)}s
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#788296]">{activeCut.source}</span>
                  {activeCut.confidence && (
                    <span className="font-mono text-[10px] text-[#64748B]">
                      conf:{activeCut.confidence}
                    </span>
                  )}
                </div>
                <p className="mt-2 text-xs sm:text-sm text-[#E8ECF2] leading-relaxed">
                  {activeCut.visualDescription || 'AI description pending or unavailable for this cut.'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 pt-3 border-t border-white/[0.07] text-xs">
                <div className={!record.measured ? 'opacity-50' : ''}>
                  <div className="text-[#788296]">Beat / Bar Offset</div>
                  <div
                    className={`mt-0.5 font-mono tabular-nums font-medium ${
                      !record.measured
                        ? 'text-[#64748B] font-sans font-normal text-[11px]'
                        : activeCut.onBeat
                        ? 'text-teal-300'
                        : 'text-[#CBD5E1]'
                    }`}
                  >
                    {!record.measured
                      ? 'not measured, capture or upload to measure'
                      : activeCut.offsetMs !== null
                      ? `${formatOffsetMs(activeCut.offsetMs)}${
                          activeCut.barOffsetMs !== null
                            ? ` / bar ${formatOffsetMs(activeCut.barOffsetMs)}`
                            : ''
                        }`
                      : 'No beat grid'}
                  </div>
                </div>
                <div className={!record.measured ? 'opacity-50' : ''}>
                  <div className="text-[#788296]">Sync (≤60 ms rule)</div>
                  <div
                    className={`mt-0.5 ${
                      !record.measured
                        ? 'text-[#64748B] text-[11px]'
                        : activeCut.onBeat
                        ? 'text-teal-300 font-medium'
                        : 'text-[#E8ECF2] font-medium'
                    }`}
                  >
                    {!record.measured
                      ? 'not measured, capture or upload to measure'
                      : activeCut.offsetMs === null
                      ? 'No audio track'
                      : activeCut.onBeat
                      ? 'On Beat'
                      : 'Off Beat'}
                  </div>
                </div>
                <div className={!record.measured ? 'opacity-50' : ''}>
                  <div className="text-[#788296]">Action Peak (measured)</div>
                  <div
                    className={`mt-0.5 font-mono tabular-nums ${
                      !record.measured ? 'text-[#64748B] font-sans text-[11px]' : 'text-[#E8ECF2]'
                    }`}
                  >
                    {!record.measured
                      ? 'not measured'
                      : activeCut.actionPeakSec !== null
                      ? (
                        <div className="space-y-0.5">
                          <div>
                            {activeCut.actionPeakSec.toFixed(2)}s
                            {activeCut.actionPeakOffsetMs !== null
                              ? ` (${formatOffsetMs(activeCut.actionPeakOffsetMs)})`
                              : ''}
                          </div>
                          {activeCut.actionPeakBarOffsetMs !== null && (
                            <div className="text-[10px] text-[#788296]">
                              bar {formatOffsetMs(activeCut.actionPeakBarOffsetMs)}
                            </div>
                          )}
                          {activeCut.actionPeakLyric && (
                            <div className="text-[10px] font-sans text-sky-300 leading-snug truncate" title={activeCut.actionPeakLyric}>
                              &ldquo;{activeCut.actionPeakLyric}&rdquo;
                            </div>
                          )}
                        </div>
                      )
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[#788296]">Shot / Angle / Move</div>
                  <div className="mt-0.5 text-[#E8ECF2] leading-snug">
                    {activeCut.shotType || '—'}
                    {activeCut.angle ? ` · ${activeCut.angle}` : ''} · {activeCut.cameraMovement || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[#788296]">Transition (AI)</div>
                  <div className="mt-0.5 text-[#E8ECF2]">
                    {activeCut.transition ? formatTransitionLabel(activeCut.transition) : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[#788296]">In Frame / DoF</div>
                  <div className="mt-0.5 text-[#CBD5E1] leading-snug">
                    {activeCut.bodyInFrame || '—'}
                    {activeCut.depthOfField ? ` · ${activeCut.depthOfField}` : ''}
                  </div>
                </div>
              </div>

              {(activeCut.lightingSetup || activeCut.composition || activeCut.transitionWhy) && (
                <div className="pt-2.5 border-t border-white/[0.07] space-y-1 text-[11px] text-[#94A3B8] leading-relaxed">
                  {activeCut.lightingSetup && (
                    <div>
                      <span className="text-[#788296]">Lighting: </span>
                      <span className="text-[#CBD5E1]">{activeCut.lightingSetup}</span>
                    </div>
                  )}
                  {activeCut.composition && (
                    <div>
                      <span className="text-[#788296]">Composition: </span>
                      <span className="text-[#CBD5E1]">{activeCut.composition}</span>
                    </div>
                  )}
                  {activeCut.transitionWhy && (
                    <div>
                      <span className="text-[#788296]">Why it cuts: </span>
                      <span className="text-[#CBD5E1]">{activeCut.transitionWhy}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-2.5 border-t border-white/[0.07] text-xs">
                <span className="text-[#788296]">Audio trigger (AI): </span>
                <span className="text-teal-300">{activeCut.audioTrigger || '—'}</span>
              </div>
            </div>
          ) : (
            <div className="py-12 text-center text-sm text-[#788296]">
              Click any cut block on the timeline or row in the shot list to inspect timing and descriptions.
            </div>
          )}
        </div>

        <div className="mt-5 pt-3 border-t border-white/[0.07] flex items-center justify-between text-xs text-[#788296]">
          <span className="truncate">{record.ai?.genre || 'Measured Analysis'}</span>
          <span className="font-mono tabular-nums whitespace-nowrap shrink-0">
            {getRecordSourceLabel(record)}
          </span>
        </div>
      </div>
    </div>
  );
}

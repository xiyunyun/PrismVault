import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play, Repeat, Volume2, VolumeX } from 'lucide-react'
import { formatDuration } from '@shared/mediaTypes'
import {
  consumePendingMediaSeek,
  extractTimestampsFromNote,
  formatTimestampTag,
  registerMediaTimeGetter,
  subscribeMediaSeek
} from '../utils/mediaPlaybackBus'

interface AudioWaveformPlayerProps {
  assetId: number
  fileUrl: string
  fileSize: number
  initialDuration: number | null
  note: string
}

const MAX_WAVEFORM_DECODE_BYTES = 60 * 1024 * 1024
const BAR_COUNT = 128
const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2]

export const AudioWaveformPlayer: React.FC<AudioWaveformPlayerProps> = ({
  assetId,
  fileUrl,
  fileSize,
  initialDuration,
  note
}) => {
  const audioRef = useRef<HTMLAudioElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const trackWrapRef = useRef<HTMLDivElement>(null)

  const [peaks, setPeaks] = useState<number[] | null>(null)
  const [decoding, setDecoding] = useState(false)
  const [decodeFailed, setDecodeFailed] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(initialDuration ?? 0)
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(1)
  const [loop, setLoop] = useState(false)
  const [speedIdx, setSpeedIdx] = useState(1)
  const [hoverRatio, setHoverRatio] = useState<number | null>(null)

  const markers = useMemo(() => extractTimestampsFromNote(note), [note])

  // Decode audio peaks off-screen via Web Audio API
  useEffect(() => {
    setPeaks(null)
    setDecodeFailed(false)
    setCurrentTime(0)
    setDuration(initialDuration ?? 0)
    setPlaying(false)

    if (fileSize > MAX_WAVEFORM_DECODE_BYTES) {
      setDecodeFailed(true)
      setDecoding(false)
      return
    }

    const ac = new AbortController()
    let audioCtx: AudioContext | null = null
    let cancelled = false
    setDecoding(true)

    ;(async () => {
      try {
        const res = await fetch(fileUrl, { signal: ac.signal })
        if (!res.ok) throw new Error('fetch failed')
        const arrayBuf = await res.arrayBuffer()
        if (cancelled) return
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        audioCtx = new Ctx()
        const decoded = await audioCtx.decodeAudioData(arrayBuf)
        if (cancelled) return
        const ch0 = decoded.getChannelData(0)
        const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null
        const step = Math.max(1, Math.floor(ch0.length / BAR_COUNT))
        const raw: number[] = new Array(BAR_COUNT)
        let maxPeak = 0.001

        for (let i = 0; i < BAR_COUNT; i++) {
          const start = i * step
          const end = Math.min(ch0.length, start + step)
          let sumSq = 0
          let peak = 0
          let count = 0
          // Stride inside large blocks for snappy decoding
          const stride = Math.max(1, Math.floor((end - start) / 256))
          for (let j = start; j < end; j += stride) {
            const s = ch1 ? (ch0[j] + ch1[j]) * 0.5 : ch0[j]
            const a = Math.abs(s)
            if (a > peak) peak = a
            sumSq += s * s
            count++
          }
          const rms = count > 0 ? Math.sqrt(sumSq / count) : 0
          const val = peak * 0.55 + rms * 0.45
          raw[i] = val
          if (val > maxPeak) maxPeak = val
        }

        const normalized = raw.map((v) => Math.max(0.06, Math.min(1, v / maxPeak)))
        if (!cancelled) {
          setPeaks(normalized)
          if (decoded.duration && Number.isFinite(decoded.duration)) {
            setDuration(decoded.duration)
          }
        }
      } catch {
        if (!cancelled && !ac.signal.aborted) {
          setDecodeFailed(true)
        }
      } finally {
        if (audioCtx) {
          audioCtx.close().catch(() => undefined)
        }
        if (!cancelled) setDecoding(false)
      }
    })()

    return () => {
      cancelled = true
      ac.abort()
      if (audioCtx) {
        audioCtx.close().catch(() => undefined)
      }
    }
  }, [assetId, fileUrl, fileSize, initialDuration])

  // Register time getter and seek listener for RightInspector timestamp notes
  const seekTo = useCallback((seconds: number) => {
    const el = audioRef.current
    if (!el) return
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : Infinity
    const target = Math.max(0, Math.min(dur, seconds))
    el.currentTime = target
    setCurrentTime(target)
    el.play().catch(() => undefined)
  }, [])

  useEffect(() => {
    const unregGetter = registerMediaTimeGetter(assetId, () => audioRef.current?.currentTime ?? null)
    const unregSeek = subscribeMediaSeek(assetId, seekTo)
    return () => {
      unregGetter()
      unregSeek()
    }
  }, [assetId, seekTo])

  // Release <audio> decoder on unmount / asset change
  useEffect(() => {
    return () => {
      const aud = audioRef.current
      if (aud) {
        try {
          aud.pause()
          aud.removeAttribute('src')
          aud.load()
        } catch {
          // ignore
        }
      }
    }
  }, [assetId])

  // Draw crisp DPR-scaled waveform bars
  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = trackWrapRef.current
    if (!canvas || !wrap) return

    const draw = () => {
      const rect = wrap.getBoundingClientRect()
      const w = Math.max(10, Math.floor(rect.width))
      const h = Math.max(40, Math.floor(rect.height))
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr)
        canvas.height = Math.floor(h * dpr)
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)

      const bars = peaks ?? Array.from({ length: BAR_COUNT }, (_, i) => 0.18 + Math.sin(i * 0.45) * 0.1 + 0.08)
      const count = bars.length
      const slot = w / count
      const barW = Math.max(1.5, slot * 0.62)
      const midY = h / 2
      const progressRatio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0

      const computed = getComputedStyle(document.documentElement)
      const accent = computed.getPropertyValue('--accent-solid').trim() || '#0078d4'
      const isDark = document.documentElement.getAttribute('data-theme') !== 'light'
      const idleColor = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.18)'
      const hoverColor = isDark ? 'rgba(255,255,255,0.42)' : 'rgba(15,23,42,0.34)'

      for (let i = 0; i < count; i++) {
        const x = i * slot + (slot - barW) / 2
        const barRatio = (i + 0.5) / count
        const amp = Math.max(4, bars[i] * (h - 14))
        const y = midY - amp / 2
        if (barRatio <= progressRatio) {
          ctx.fillStyle = accent
        } else if (hoverRatio != null && barRatio <= hoverRatio) {
          ctx.fillStyle = hoverColor
        } else {
          ctx.fillStyle = idleColor
        }
        ctx.beginPath()
        ctx.roundRect(x, y, barW, amp, 2)
        ctx.fill()
      }

      if (hoverRatio != null) {
        const hx = Math.max(0, Math.min(w, hoverRatio * w))
        ctx.fillStyle = isDark ? 'rgba(255,255,255,0.65)' : 'rgba(15,23,42,0.55)'
        ctx.fillRect(hx - 0.5, 0, 1, h)
      }
    }

    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [peaks, currentTime, duration, hoverRatio])

  const seekFromClientX = (clientX: number) => {
    const wrap = trackWrapRef.current
    if (!wrap || !duration) return
    const rect = wrap.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
    const el = audioRef.current
    if (el) {
      const target = ratio * duration
      el.currentTime = target
      setCurrentTime(target)
    }
  }

  const togglePlay = () => {
    const el = audioRef.current
    if (!el) return
    if (el.paused) el.play().catch(() => undefined)
    else el.pause()
  }

  const cycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % SPEED_OPTIONS.length
    setSpeedIdx(nextIdx)
    if (audioRef.current) audioRef.current.playbackRate = SPEED_OPTIONS[nextIdx]
  }

  return (
    <div className="w-full space-y-3">
      <audio
        ref={audioRef}
        key={assetId}
        src={fileUrl}
        autoPlay
        loop={loop}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (d && Number.isFinite(d)) setDuration(d)
          e.currentTarget.volume = volume
          e.currentTarget.muted = muted
          e.currentTarget.playbackRate = SPEED_OPTIONS[speedIdx]
          const pending = consumePendingMediaSeek(assetId)
          if (pending != null) {
            e.currentTarget.currentTime = Math.min(d || pending, pending)
            setCurrentTime(e.currentTarget.currentTime)
          }
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        className={decodeFailed ? 'w-full' : 'hidden'}
        controls={decodeFailed}
      />

      {!decodeFailed && (
        <>
          {/* Interactive Waveform Canvas */}
          <div
            ref={trackWrapRef}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              seekFromClientX(e.clientX)
            }}
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
              setHoverRatio(ratio)
              if (e.buttons === 1) seekFromClientX(e.clientX)
            }}
            onPointerLeave={() => setHoverRatio(null)}
            className="w-full h-24 rounded-xl border relative cursor-pointer select-none overflow-hidden"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              touchAction: 'none'
            }}
            title="点击或拖动波形跳转播放进度"
          >
            <canvas ref={canvasRef} className="w-full h-full block" />

            {/* Timestamp Note Pins along waveform */}
            {duration > 0 &&
              markers.map((mk) => {
                const pct = Math.max(0, Math.min(100, (mk.seconds / duration) * 100))
                return (
                  <button
                    key={mk.seconds}
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      seekTo(mk.seconds)
                    }}
                    className="absolute top-1.5 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-amber-400 border border-black/40 shadow hover:scale-125 transition-transform cursor-pointer z-10"
                    style={{ left: `${pct}%` }}
                    title={`${mk.label}${mk.snippet ? ` — ${mk.snippet}` : ''}`}
                  />
                )
              })}

            {hoverRatio != null && duration > 0 && (
              <div
                className="pointer-events-none absolute top-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[11px] font-mono tabular-nums -translate-x-1/2"
                style={{ left: `${Math.max(8, Math.min(92, hoverRatio * 100))}%` }}
              >
                {formatTimestampTag(hoverRatio * duration)}
              </div>
            )}

            {decoding && (
              <div
                className="pointer-events-none absolute bottom-1 right-2 text-[11px]"
                style={{ color: 'var(--text-muted)' }}
              >
                生成波形中...
              </div>
            )}
          </div>

          {/* Transport Controls */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={togglePlay}
                className="w-9 h-9 rounded-full flex items-center justify-center text-white shadow cursor-pointer hover:opacity-95"
                style={{ backgroundColor: 'var(--accent-solid)' }}
                title={playing ? '暂停' : '播放'}
              >
                {playing ? <Pause className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white ml-0.5" />}
              </button>
              <span className="text-xs font-mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                {formatDuration(currentTime)} / {formatDuration(duration || initialDuration || 0)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={cycleSpeed}
                className="h-7 px-2 rounded-md border text-xs font-mono hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                title="切换播放倍速"
              >
                {SPEED_OPTIONS[speedIdx]}×
              </button>
              <button
                type="button"
                onClick={() => setLoop((v) => !v)}
                className="h-7 w-7 rounded-md border flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{
                  borderColor: loop ? 'var(--accent)' : 'var(--border-subtle)',
                  color: loop ? 'var(--accent)' : 'var(--text-muted)'
                }}
                title="循环播放"
              >
                <Repeat className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !muted
                  setMuted(next)
                  if (audioRef.current) audioRef.current.muted = next
                }}
                className="h-7 w-7 rounded-md flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
                title={muted ? '取消静音' : '静音'}
              >
                {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  setVolume(v)
                  setMuted(v === 0)
                  if (audioRef.current) {
                    audioRef.current.volume = v
                    audioRef.current.muted = v === 0
                  }
                }}
                className="w-16 accent-sky-500 cursor-pointer"
                title="音量"
              />
            </div>
          </div>
        </>
      )}

      {/* Clickable Timestamp Note Chips */}
      {markers.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {markers.map((mk) => (
            <button
              key={mk.seconds}
              type="button"
              onClick={() => seekTo(mk.seconds)}
              className="px-2 py-0.5 rounded-full text-xs border hover:border-[var(--accent)] cursor-pointer inline-flex items-center gap-1"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
              title={mk.snippet || `跳转到 ${mk.label}`}
            >
              <span className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>
                {mk.label}
              </span>
              {mk.snippet && (
                <span className="max-w-[120px] truncate" style={{ color: 'var(--text-secondary)' }}>
                  {mk.snippet}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

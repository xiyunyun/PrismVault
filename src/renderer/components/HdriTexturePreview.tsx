import React, { useCallback, useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import { AlertCircle, Camera, Globe, Image as ImageIcon, Loader2, RotateCcw, Sun } from 'lucide-react'
import type { Asset } from '@shared/types'
import { getFileMediaUrl } from '../utils/mediaUrl'

interface HdriTexturePreviewProps {
  asset: Asset
  onThumbSaved?: (payload: { assetId: number; thumbPath: string }) => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

type ViewMode = 'sphere' | 'flat'

export const HdriTexturePreview: React.FC<HdriTexturePreviewProps> = ({
  asset,
  onThumbSaved,
  onToast
}) => {
  const mountRef = useRef<HTMLDivElement>(null)
  const [viewMode, setViewMode] = useState<ViewMode>('sphere')
  const [exposureEv, setExposureEv] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [texDims, setTexDims] = useState<{ w: number; h: number } | null>(null)
  const [savingCover, setSavingCover] = useState(false)

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null)
  const sceneRef = useRef<THREE.Scene | null>(null)
  const activeCameraRef = useRef<THREE.Camera | null>(null)
  const sphereMeshRef = useRef<THREE.Mesh | null>(null)
  const flatMeshRef = useRef<THREE.Mesh | null>(null)
  const perspCamRef = useRef<THREE.PerspectiveCamera | null>(null)
  const orthoCamRef = useRef<THREE.OrthographicCamera | null>(null)
  const controlsRef = useRef<OrbitControls | null>(null)
  const texAspectRef = useRef(2)
  const viewModeRef = useRef<ViewMode>('sphere')
  const exposureRef = useRef(0)
  const renderOnceRef = useRef<() => void>(() => {})

  viewModeRef.current = viewMode
  exposureRef.current = exposureEv

  const captureDataUrl = useCallback((): string | null => {
    const renderer = rendererRef.current
    const scene = sceneRef.current
    const cam = activeCameraRef.current
    if (!renderer || !scene || !cam) return null
    renderer.render(scene, cam)
    const src = renderer.domElement
    const maxDim = 480
    const scale = Math.min(1, maxDim / Math.max(src.width, src.height, 1))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(src.width * scale))
    canvas.height = Math.max(1, Math.round(src.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  }, [])

  const handleSaveCover = useCallback(async () => {
    if (savingCover) return
    setSavingCover(true)
    try {
      const dataUrl = captureDataUrl()
      if (!dataUrl) throw new Error('no frame')
      const saved = await window.api.assets.saveRenderedThumb(asset.id, dataUrl)
      if (saved) {
        onThumbSaved?.({ assetId: asset.id, thumbPath: saved })
        onToast?.('已将当前 HDRI 视角设为封面', 'success')
      } else {
        onToast?.('保存封面失败', 'error')
      }
    } catch {
      onToast?.('截取 HDRI 画面失败', 'error')
    } finally {
      setSavingCover(false)
    }
  }, [asset.id, captureDataUrl, onThumbSaved, onToast, savingCover])

  const fitFlatCamera = useCallback(() => {
    const container = mountRef.current
    const ortho = orthoCamRef.current
    if (!container || !ortho) return
    const w = Math.max(1, container.clientWidth)
    const h = Math.max(1, container.clientHeight)
    const viewAspect = w / h
    const texAspect = texAspectRef.current || 2
    let halfH = 0.55
    let halfW = halfH * viewAspect
    if (halfW < 0.55 * texAspect) {
      halfW = 0.55 * texAspect
      halfH = halfW / viewAspect
    }
    ortho.left = -halfW
    ortho.right = halfW
    ortho.top = halfH
    ortho.bottom = -halfH
    ortho.position.set(0, 0, 2)
    ortho.zoom = 1
    ortho.lookAt(0, 0, 0)
    ortho.updateProjectionMatrix()
  }, [])

  const handleResetView = useCallback(() => {
    const persp = perspCamRef.current
    const controls = controlsRef.current
    if (viewModeRef.current === 'sphere' && persp && controls) {
      persp.fov = 65
      persp.position.set(0, 0, 0.1)
      persp.updateProjectionMatrix()
      controls.target.set(0, 0, 0)
      controls.update()
    } else {
      fitFlatCamera()
    }
    renderOnceRef.current()
  }, [fitFlatCamera])

  useEffect(() => {
    const renderer = rendererRef.current
    if (renderer) {
      renderer.toneMappingExposure = Math.pow(2, exposureEv)
      renderOnceRef.current()
    }
  }, [exposureEv])

  useEffect(() => {
    const sphere = sphereMeshRef.current
    const flat = flatMeshRef.current
    const persp = perspCamRef.current
    const ortho = orthoCamRef.current
    const controls = controlsRef.current
    if (!sphere || !flat || !persp || !ortho) return

    if (viewMode === 'sphere') {
      sphere.visible = true
      flat.visible = false
      activeCameraRef.current = persp
      if (controls) controls.enabled = true
    } else {
      sphere.visible = false
      flat.visible = true
      fitFlatCamera()
      activeCameraRef.current = ortho
      if (controls) controls.enabled = false
    }
    renderOnceRef.current()
  }, [viewMode, fitFlatCamera])

  useEffect(() => {
    const container = mountRef.current
    if (!container) return

    let disposed = false
    let rafId = 0
    let loadedTex: THREE.DataTexture | null = null

    setLoading(true)
    setError(null)
    setTexDims(null)

    const width = Math.max(1, container.clientWidth)
    const height = Math.max(1, container.clientHeight)

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(width, height)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = Math.pow(2, exposureRef.current)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    container.innerHTML = ''
    container.appendChild(renderer.domElement)
    rendererRef.current = renderer

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#101318')
    sceneRef.current = scene

    const persp = new THREE.PerspectiveCamera(65, width / height, 0.05, 100)
    persp.position.set(0, 0, 0.1)
    perspCamRef.current = persp

    const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10)
    ortho.position.set(0, 0, 2)
    orthoCamRef.current = ortho

    activeCameraRef.current = viewModeRef.current === 'sphere' ? persp : ortho

    const controls = new OrbitControls(persp, renderer.domElement)
    controls.enableZoom = false
    controls.enablePan = false
    controls.rotateSpeed = -0.35
    controls.target.set(0, 0, 0)
    controls.enabled = viewModeRef.current === 'sphere'
    controls.update()
    controlsRef.current = controls

    const sphereGeo = new THREE.SphereGeometry(20, 64, 32)
    sphereGeo.scale(-1, 1, 1)
    const sphereMat = new THREE.MeshBasicMaterial({ side: THREE.FrontSide })
    const sphereMesh = new THREE.Mesh(sphereGeo, sphereMat)
    sphereMesh.visible = viewModeRef.current === 'sphere'
    scene.add(sphereMesh)
    sphereMeshRef.current = sphereMesh

    const flatGeo = new THREE.PlaneGeometry(2, 1)
    const flatMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
    const flatMesh = new THREE.Mesh(flatGeo, flatMat)
    flatMesh.visible = viewModeRef.current === 'flat'
    scene.add(flatMesh)
    flatMeshRef.current = flatMesh

    const renderOnce = () => {
      if (disposed || !activeCameraRef.current) return
      renderer.render(scene, activeCameraRef.current)
    }
    renderOnceRef.current = renderOnce

    const scheduleRender = () => {
      if (rafId || disposed) return
      rafId = requestAnimationFrame(() => {
        rafId = 0
        renderOnce()
      })
    }

    controls.addEventListener('change', scheduleRender)

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (viewModeRef.current === 'sphere') {
        persp.fov = Math.max(25, Math.min(105, persp.fov + e.deltaY * 0.04))
        persp.updateProjectionMatrix()
      } else {
        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
        ortho.zoom = Math.max(0.5, Math.min(12, ortho.zoom * factor))
        ortho.updateProjectionMatrix()
      }
      scheduleRender()
    }
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false })

    const resizeObserver = new ResizeObserver(() => {
      if (disposed) return
      const nw = Math.max(1, container.clientWidth)
      const nh = Math.max(1, container.clientHeight)
      renderer.setSize(nw, nh)
      persp.aspect = nw / nh
      persp.updateProjectionMatrix()
      fitFlatCamera()
      scheduleRender()
    })
    resizeObserver.observe(container)

    const url = getFileMediaUrl(asset.id)
    const lower = asset.ext.toLowerCase()
    const loader = lower === '.exr' ? new EXRLoader() : new HDRLoader()

    loader.load(
      url,
      (tex) => {
        if (disposed) {
          tex.dispose()
          return
        }
        loadedTex = tex
        tex.mapping = THREE.EquirectangularReflectionMapping
        tex.minFilter = THREE.LinearFilter
        tex.magFilter = THREE.LinearFilter
        tex.needsUpdate = true

        const tw = tex.image?.width || 2
        const th = tex.image?.height || 1
        texAspectRef.current = tw / Math.max(1, th)
        setTexDims({ w: tw, h: th })

        flatGeo.dispose()
        flatMesh.geometry = new THREE.PlaneGeometry(texAspectRef.current, 1)

        sphereMat.map = tex
        sphereMat.needsUpdate = true
        flatMat.map = tex
        flatMat.needsUpdate = true

        fitFlatCamera()
        setLoading(false)
        renderOnce()

        // Auto-save thumbnail for EXR/HDR assets that don't have one yet
        if (!asset.thumbPath) {
          try {
            const prevCam = activeCameraRef.current
            sphereMesh.visible = false
            flatMesh.visible = true
            activeCameraRef.current = ortho
            renderer.render(scene, ortho)
            const src = renderer.domElement
            const maxDim = 480
            const scale = Math.min(1, maxDim / Math.max(src.width, src.height, 1))
            const c = document.createElement('canvas')
            c.width = Math.max(1, Math.round(src.width * scale))
            c.height = Math.max(1, Math.round(src.height * scale))
            const ctx = c.getContext('2d')
            if (ctx) {
              ctx.drawImage(src, 0, 0, c.width, c.height)
              const dataUrl = c.toDataURL('image/png')
              window.api.assets
                .saveRenderedThumb(asset.id, dataUrl)
                .then((saved) => {
                  if (!disposed && saved) onThumbSaved?.({ assetId: asset.id, thumbPath: saved })
                })
                .catch(() => undefined)
            }
            sphereMesh.visible = viewModeRef.current === 'sphere'
            flatMesh.visible = viewModeRef.current === 'flat'
            activeCameraRef.current = prevCam
            renderOnce()
          } catch {
            // ignore auto-thumb errors
          }
        }
      },
      undefined,
      (err) => {
        if (disposed) return
        setLoading(false)
        setError(err instanceof Error ? err.message : '无法解析此 HDR/EXR 贴图文件')
      }
    )

    return () => {
      disposed = true
      if (rafId) cancelAnimationFrame(rafId)
      resizeObserver.disconnect()
      renderer.domElement.removeEventListener('wheel', onWheel)
      controls.removeEventListener('change', scheduleRender)
      controls.dispose()
      sphereGeo.dispose()
      sphereMat.dispose()
      flatMesh.geometry.dispose()
      flatMat.dispose()
      loadedTex?.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      rendererRef.current = null
      sceneRef.current = null
      activeCameraRef.current = null
      sphereMeshRef.current = null
      flatMeshRef.current = null
      perspCamRef.current = null
      orthoCamRef.current = null
      controlsRef.current = null
    }
  }, [asset.id, asset.ext, fitFlatCamera])

  return (
    <div className="w-full h-full relative overflow-hidden flex flex-col bg-[#101318]">
      {/* Viewport */}
      <div ref={mountRef} className="flex-1 min-h-0 w-full cursor-grab active:cursor-grabbing" />

      {/* Top Info Pill */}
      {texDims && !error && (
        <div className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded-md bg-black/60 border border-white/15 text-xs font-mono text-neutral-200 backdrop-blur-sm">
          {asset.ext.replace('.', '').toUpperCase()} · {texDims.w}×{texDims.h} ·{' '}
          {viewMode === 'sphere' ? '拖拽环视 / 滚轮缩放视角' : '滚轮缩放平面'}
        </div>
      )}

      {/* Bottom Floating Controls */}
      {!error && (
        <div
          className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-wrap items-center gap-2.5 px-3.5 py-2 rounded-xl border shadow-xl backdrop-blur-md text-xs"
          style={{
            backgroundColor: 'rgba(18, 22, 30, 0.84)',
            borderColor: 'rgba(255, 255, 255, 0.14)',
            color: '#f1f5f9'
          }}
        >
          <div className="flex items-center p-0.5 rounded-lg bg-white/10">
            <button
              type="button"
              onClick={() => setViewMode('sphere')}
              className={`px-2.5 h-7 rounded-md flex items-center gap-1.5 cursor-pointer transition-colors ${
                viewMode === 'sphere' ? 'bg-[var(--accent-solid)] text-white' : 'text-neutral-300 hover:text-white'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              360° 全景球
            </button>
            <button
              type="button"
              onClick={() => setViewMode('flat')}
              className={`px-2.5 h-7 rounded-md flex items-center gap-1.5 cursor-pointer transition-colors ${
                viewMode === 'flat' ? 'bg-[var(--accent-solid)] text-white' : 'text-neutral-300 hover:text-white'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              平面展开
            </button>
          </div>

          <div className="w-px h-5 bg-white/15" />

          <div className="flex items-center gap-2">
            <Sun className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span className="text-neutral-300 shrink-0">曝光</span>
            <input
              type="range"
              min={-4}
              max={4}
              step={0.1}
              value={exposureEv}
              onChange={(e) => setExposureEv(Number(e.target.value))}
              className="w-28 accent-sky-400 cursor-pointer"
            />
            <span className="font-mono tabular-nums w-12 text-right text-amber-200">
              {exposureEv >= 0 ? `+${exposureEv.toFixed(1)}` : exposureEv.toFixed(1)} EV
            </span>
          </div>

          <div className="w-px h-5 bg-white/15" />

          <button
            type="button"
            onClick={handleResetView}
            className="h-7 px-2 rounded-md hover:bg-white/10 flex items-center gap-1 text-neutral-200 cursor-pointer"
            title="重置视角"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            重置
          </button>

          <button
            type="button"
            disabled={loading || savingCover}
            onClick={handleSaveCover}
            className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-45 flex items-center gap-1 text-neutral-100 cursor-pointer"
            title="将当前曝光与视角设为素材缩略图"
          >
            <Camera className="w-3.5 h-3.5" />
            设为封面
          </button>
        </div>
      )}

      {/* Loading overlay */}
      {loading && !error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[#101318]/85 text-neutral-200 z-10">
          <Loader2 className="w-7 h-7 animate-spin text-sky-400" />
          <span className="text-xs">正在解析 {asset.ext.toUpperCase()} 高动态范围贴图...</span>
        </div>
      )}

      {/* Error overlay */}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center p-6 bg-[#101318] z-10">
          <div
            className="max-w-md rounded-xl border p-6 text-center space-y-3"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <AlertCircle className="w-10 h-10 mx-auto text-amber-400" />
            <div className="text-sm font-semibold">HDRI / EXR 贴图解析失败</div>
            <p className="text-xs break-all" style={{ color: 'var(--text-secondary)' }}>
              {error}
            </p>
            <button
              type="button"
              onClick={() => window.api.system.openExternal(asset.filePath)}
              className="h-8 px-4 rounded-md text-xs font-medium text-white cursor-pointer"
              style={{ backgroundColor: 'var(--accent-solid)' }}
            >
              用系统默认软件打开
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

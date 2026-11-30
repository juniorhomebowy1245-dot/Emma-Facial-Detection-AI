import { useState, useRef, useEffect, useCallback } from 'react';
import {
  Camera,
  Upload,
  Radio,
  KeyRound,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Sliders,
  ExternalLink,
  RefreshCw,
  Eye,
  EyeOff,
  Zap,
  X,
} from 'lucide-react';
import {
  checkCloudHealth,
  getApiConfig,
  saveApiConfig,
  resetApiConfig,
  predictImageBlob,
  streamRtspPredictions,
} from './services/ultralyticsApi';

const SAMPLE_PRESETS = [
  { id: 'emma-group', label: 'Emma Group', url: '/emma_sample.jpg' },
  { id: 'non-target', label: 'Non-Target', url: '/emma_group.jpg' },
];

const BUST_VIDEO_URL =
  'https://d2ol7oe51mr4n9.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/24f3c998-86fb-4f1d-9906-07c7fa740f8a.mp4';

export default function App() {
  // Default Light Lavender Mode (#F6EAF2) — toggles to Dark Mode via top-right icon
  const [theme, setTheme] = useState('light');
  const [menuOpen, setMenuOpen] = useState(false);

  // Mode & media state
  const [mode, setMode] = useState('upload'); // 'upload' | 'webcam' | 'rtsp'
  const [imageSrc, setImageSrc] = useState(SAMPLE_PRESETS[0].url);
  const [currentFile, setCurrentFile] = useState(null);
  const [isDragging, setIsDragging] = useState(false);

  // Scan state machine
  const [isScanning, setIsScanning] = useState(false);
  const [scanLabel, setScanLabel] = useState('Scanning...');
  const [errorMessage, setErrorMessage] = useState(null);

  // Cloud Run health & drawers/modals
  const [cloudOnline, setCloudOnline] = useState(null);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [showParamsDrawer, setShowParamsDrawer] = useState(false);
  const [modalKey, setModalKey] = useState('');
  const [modalUrl, setModalUrl] = useState('');
  const [showKeyText, setShowKeyText] = useState(false);

  // Inference parameters (calibrated conf=0.50 + Single-Target Lock)
  const [conf, setConf] = useState(0.5);
  const [iou, setIou] = useState(0.5);
  const [showConfidencePct, setShowConfidencePct] = useState(true);
  const [singleTargetOnly, setSingleTargetOnly] = useState(true);

  // Results & telemetry
  const [resultData, setResultData] = useState(null);
  const [faceCrops, setFaceCrops] = useState([]);

  // Webcam & RTSP state
  const [isStreaming, setIsStreaming] = useState(false);
  const [isCapturedFrozen, setIsCapturedFrozen] = useState(false);
  const [autoTrackLive, setAutoTrackLive] = useState(true);
  const [rtspUrl, setRtspUrl] = useState('rtsp://user:password@camera.example.com:554/stream');
  const [rtspActive, setRtspActive] = useState(false);
  const [rtspEvents, setRtspEvents] = useState([]);

  // Refs
  const imageRef = useRef(null);
  const canvasRef = useRef(null);
  const videoRef = useRef(null);
  const bustVideoRef = useRef(null);
  const fileInputRef = useRef(null);
  const rtspAbortRef = useRef(null);
  const isFirstSliderRender = useRef(true);
  const liveDetectionsRef = useRef([]);
  const liveInFlightRef = useRef(false);
  const capturedCanvasRef = useRef(null);

  // Sync theme attribute to <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#F6EAF2' : '#090a0f');
  }, [theme]);

  // MindAI horizontal mouse-scrub controller for translucent iridescent figure
  useEffect(() => {
    const v = bustVideoRef.current;
    if (!v) return;

    let reduced = false;
    try {
      reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      // ignore
    }

    const SENSITIVITY = 0.8;
    const EPSILON = 0.04;
    let prevX = null;
    let targetTime = 0;
    let seeking = false;
    let requested = -1;

    v.pause();
    const anchor = () => {
      targetTime = v.currentTime || 0.001;
      requested = targetTime;
      if (!v.currentTime) {
        try {
          v.currentTime = 0.001;
        } catch {
          // ignore
        }
      }
    };

    if (reduced) {
      v.pause();
      if (v.readyState >= 2) anchor();
      else v.addEventListener('loadeddata', anchor, { once: true });
      return;
    }

    let hasHover = true;
    try {
      hasHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    } catch {
      // ignore
    }

    if (!hasHover) {
      const playMobile = () => {
        const p = v.play();
        if (p && p.catch) p.catch(() => {});
      };
      if (v.readyState >= 3) playMobile();
      else v.addEventListener('canplay', playMobile, { once: true });
      return;
    }

    const getDuration = () =>
      typeof v.duration === 'number' && isFinite(v.duration) && v.duration > 0 ? v.duration : 0;

    const pump = () => {
      if (seeking || Math.abs(targetTime - v.currentTime) < EPSILON) return;
      seeking = true;
      requested = targetTime;
      try {
        v.currentTime = targetTime;
      } catch {
        seeking = false;
      }
    };

    const onSeeked = () => {
      seeking = false;
      if (targetTime !== requested) pump();
    };

    const onMouseMove = (e) => {
      const d = getDuration();
      if (prevX === null || !d) {
        prevX = e.clientX;
        return;
      }
      const delta = prevX - e.clientX;
      prevX = e.clientX;
      if (!delta) return;
      const next = targetTime + (delta / window.innerWidth) * SENSITIVITY * d;
      targetTime = Math.max(0, Math.min(d, next));
      pump();
    };

    const resetAnchor = () => {
      prevX = null;
    };

    v.addEventListener('seeked', onSeeked);
    if (v.readyState >= 2) anchor();
    else v.addEventListener('loadeddata', anchor, { once: true });

    window.addEventListener('mousemove', onMouseMove, { passive: true });
    document.addEventListener('mouseleave', resetAnchor);
    window.addEventListener('blur', resetAnchor);

    return () => {
      v.removeEventListener('seeked', onSeeked);
      window.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseleave', resetAnchor);
      window.removeEventListener('blur', resetAnchor);
    };
  }, []);

  const startScanFeedback = useCallback((msg = 'Verifying via Ultralytics...') => {
    setIsScanning(true);
    setScanLabel(msg);
    setErrorMessage(null);
  }, []);

  const stopScanFeedback = useCallback(() => {
    setIsScanning(false);
  }, []);

  useEffect(() => {
    const cfg = getApiConfig();
    setModalKey(cfg.apiKey);
    setModalUrl(cfg.endpointUrl);
    checkCloudHealth().then((res) => setCloudOnline(res.online));
  }, []);

  // Draw image + high-visibility Ultralytics bounding boxes onto canvas
  const drawBoxesOnCanvas = useCallback(
    (source, detections, width, height, { skipCrops = false } = {}) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;

      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(source, 0, 0, width, height);

      let visibleDetections = detections.filter((d) => d.box);
      if (singleTargetOnly && visibleDetections.length > 1) {
        visibleDetections = [
          visibleDetections.reduce((best, cur) =>
            cur.confidence > best.confidence ? cur : best
          ),
        ];
      }

      const extracted = [];

      visibleDetections.forEach((det) => {
        const { x1, y1, x2, y2 } = det.box;
        const bw = Math.max(1, x2 - x1);
        const bh = Math.max(1, y2 - y1);

        const strokeColor = det.isEmma ? '#002aff' : '#f59e0b';
        const fillTint = det.isEmma ? 'rgba(0, 42, 255, 0.12)' : 'rgba(245, 158, 11, 0.12)';
        const lineW = Math.max(3, Math.round(width / 240));

        // Subtle translucent highlight inside bounding box
        ctx.fillStyle = fillTint;
        ctx.fillRect(x1, y1, bw, bh);

        // Main bounding box outline
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = lineW;
        ctx.strokeRect(x1, y1, bw, bh);

        // Prominent corner reticle brackets
        const cornerLen = Math.min(bw * 0.28, bh * 0.28, Math.max(14, Math.round(width / 35)));
        ctx.lineWidth = Math.max(4, lineW + 1.5);
        ctx.beginPath();
        // Top-left
        ctx.moveTo(x1, y1 + cornerLen);
        ctx.lineTo(x1, y1);
        ctx.lineTo(x1 + cornerLen, y1);
        // Top-right
        ctx.moveTo(x2 - cornerLen, y1);
        ctx.lineTo(x2, y1);
        ctx.lineTo(x2, y1 + cornerLen);
        // Bottom-left
        ctx.moveTo(x1, y2 - cornerLen);
        ctx.lineTo(x1, y2);
        ctx.lineTo(x1 + cornerLen, y2);
        // Bottom-right
        ctx.moveTo(x2 - cornerLen, y2);
        ctx.lineTo(x2, y2);
        ctx.lineTo(x2, y2 - cornerLen);
        ctx.stroke();

        // High-contrast pill label badge indicating the person
        const pct = `${(det.confidence * 100).toFixed(1)}%`;
        const labelText = showConfidencePct ? `${det.name} • ${pct}` : det.name;
        const fontSize = Math.max(15, Math.round(width / 40));
        ctx.font = `700 ${fontSize}px Questrial, system-ui, sans-serif`;

        const metrics = ctx.measureText(labelText);
        const padX = Math.max(10, Math.round(fontSize * 0.55));
        const padY = Math.max(5, Math.round(fontSize * 0.3));
        const pillW = metrics.width + padX * 2;
        const pillH = fontSize + padY * 2;

        const pillX = Math.min(Math.max(4, x1), Math.max(4, width - pillW - 4));
        const pillY = y1 - pillH - 6 >= 4 ? y1 - pillH - 6 : y1 + 4;

        ctx.fillStyle = strokeColor;
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(pillX, pillY, pillW, pillH, 999);
        } else {
          ctx.rect(pillX, pillY, pillW, pillH);
        }
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.fillText(labelText, pillX + padX, pillY + pillH / 2 + 1);

        if (!skipCrops) {
          try {
            const c = document.createElement('canvas');
            c.width = 112;
            c.height = 112;
            const cctx = c.getContext('2d');
            cctx.drawImage(source, x1, y1, bw, bh, 0, 0, 112, 112);
            extracted.push({
              id: det.id,
              name: det.name,
              confidence: pct,
              isEmma: det.isEmma,
              src: c.toDataURL('image/jpeg', 0.9),
            });
          } catch {
            // ignore crop errors
          }
        }
      });

      if (!skipCrops) {
        setFaceCrops(extracted);
      }
    },
    [showConfidencePct, singleTargetOnly]
  );

  // Run Cloud Run inference on image element
  const runInferenceOnCurrentImage = useCallback(
    async (imgEl, explicitFile = null, confOverride = conf, iouOverride = iou) => {
      if (!imgEl || !imgEl.complete || imgEl.naturalWidth === 0) return;

      const w = imgEl.naturalWidth || imgEl.width;
      const h = imgEl.naturalHeight || imgEl.height;

      // Render image immediately before inference completes
      drawBoxesOnCanvas(imgEl, [], w, h, { skipCrops: true });
      startScanFeedback('Running Ultralytics detection...');
      try {
        // Normalize EXIF orientation and cap max dimension at 1280px for fast, aligned mobile uploads
        const maxDim = 1280;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const sendW = Math.max(1, Math.round(w * scale));
        const sendH = Math.max(1, Math.round(h * scale));
        const off = document.createElement('canvas');
        off.width = sendW;
        off.height = sendH;
        off.getContext('2d').drawImage(imgEl, 0, 0, sendW, sendH);
        const blobToSend = await new Promise((resolve) =>
          off.toBlob((b) => resolve(b), 'image/jpeg', 0.9)
        );

        const prediction = await predictImageBlob(blobToSend, {
          conf: confOverride,
          iou: iouOverride,
          imgsz: 640,
          naturalWidth: w,
          naturalHeight: h,
        });

        setCloudOnline(true);
        setResultData(prediction);
        drawBoxesOnCanvas(imgEl, prediction.detections, w, h);
      } catch (err) {
        console.error('Prediction error:', err);
        setErrorMessage(err.message || 'Inference failed.');
        setResultData(null);
        setFaceCrops([]);
        drawBoxesOnCanvas(imgEl, [], w, h);
      } finally {
        stopScanFeedback();
      }
    },
    [conf, iou, drawBoxesOnCanvas, startScanFeedback, stopScanFeedback]
  );

  useEffect(() => {
    if (mode !== 'upload') return;
    const el = imageRef.current;
    if (!el) return;

    const trigger = () => runInferenceOnCurrentImage(el, currentFile);
    if (el.complete && el.naturalWidth > 0) trigger();
    else el.onload = trigger;
  }, [imageSrc, mode]);

  useEffect(() => {
    if (isFirstSliderRender.current) {
      isFirstSliderRender.current = false;
      return;
    }
    if (mode !== 'upload' || !imageRef.current) return;
    const timer = setTimeout(() => {
      runInferenceOnCurrentImage(imageRef.current, currentFile, conf, iou);
    }, 280);
    return () => clearTimeout(timer);
  }, [conf, iou]);

  useEffect(() => {
    if (!resultData) return;
    if (mode === 'upload' && imageRef.current) {
      const el = imageRef.current;
      const w = el.naturalWidth || el.width;
      const h = el.naturalHeight || el.height;
      if (w && h) drawBoxesOnCanvas(el, resultData.detections, w, h);
    } else if (mode === 'webcam' && isCapturedFrozen && capturedCanvasRef.current) {
      const c = capturedCanvasRef.current;
      drawBoxesOnCanvas(c, resultData.detections, c.width, c.height);
    }
  }, [showConfidencePct, singleTargetOnly]);

  const handleFileSelect = (file) => {
    if (!file || !file.type.startsWith('image/')) {
      setErrorMessage('Please select a valid image file (JPG, PNG, WEBP).');
      return;
    }
    setCurrentFile(file);
    const reader = new FileReader();
    reader.onload = (ev) => setImageSrc(ev.target.result);
    reader.readAsDataURL(file);
  };

  const handleSelectPreset = (url) => {
    setCurrentFile(null);
    setImageSrc(url);
    setMode('upload');
  };

  const stopCamera = useCallback(() => {
    if (videoRef.current?.srcObject) {
      videoRef.current.srcObject.getTracks().forEach((t) => t.stop());
      videoRef.current.srcObject = null;
    }
    liveDetectionsRef.current = [];
    liveInFlightRef.current = false;
    capturedCanvasRef.current = null;
    setIsCapturedFrozen(false);
    setIsStreaming(false);
    stopScanFeedback();
  }, [stopScanFeedback]);

  const resumeLiveCamera = useCallback(() => {
    capturedCanvasRef.current = null;
    liveDetectionsRef.current = [];
    setIsCapturedFrozen(false);
  }, []);

  const captureWebcamAndPredict = useCallback(async ({ silent = false } = {}) => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return;
    if (silent && liveInFlightRef.current) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return;

    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    off.getContext('2d').drawImage(video, 0, 0, w, h);

    // Freeze the exact captured frame immediately on manual capture so it sticks with the bounding box
    if (!silent) {
      capturedCanvasRef.current = off;
      setIsCapturedFrozen(true);
      drawBoxesOnCanvas(off, [], w, h, { skipCrops: true });
      startScanFeedback('Capturing & matching face...');
    }

    liveInFlightRef.current = true;
    try {
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(w, h));
      const sendW = Math.max(1, Math.round(w * scale));
      const sendH = Math.max(1, Math.round(h * scale));
      const sendCanvas = document.createElement('canvas');
      sendCanvas.width = sendW;
      sendCanvas.height = sendH;
      sendCanvas.getContext('2d').drawImage(off, 0, 0, sendW, sendH);

      const blob = await new Promise((resolve) =>
        sendCanvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
      );
      const prediction = await predictImageBlob(blob, {
        conf,
        iou,
        imgsz: 640,
        naturalWidth: w,
        naturalHeight: h,
      });
      setCloudOnline(true);
      setResultData(prediction);
      liveDetectionsRef.current = prediction.detections;
      drawBoxesOnCanvas(!silent ? off : video, prediction.detections, w, h);
    } catch (err) {
      if (!silent) {
        setErrorMessage(err.message || 'Webcam inference error.');
        drawBoxesOnCanvas(off, [], w, h);
      } else {
        liveDetectionsRef.current = [];
      }
    } finally {
      liveInFlightRef.current = false;
      if (!silent) stopScanFeedback();
    }
  }, [conf, iou, drawBoxesOnCanvas, startScanFeedback, stopScanFeedback]);

  // Continuous live video feed + bounding box overlay in Camera mode (paused when a capture is frozen)
  useEffect(() => {
    if (mode !== 'webcam' || !isStreaming || isCapturedFrozen) return;
    let rafId = 0;

    const renderFrame = () => {
      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        drawBoxesOnCanvas(
          video,
          liveDetectionsRef.current,
          video.videoWidth,
          video.videoHeight,
          { skipCrops: true }
        );
      }
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [mode, isStreaming, isCapturedFrozen, drawBoxesOnCanvas]);

  // Periodic live bounding box detection when Auto-Track is active (paused when frozen)
  useEffect(() => {
    if (mode !== 'webcam' || !isStreaming || !autoTrackLive || isCapturedFrozen) return;
    captureWebcamAndPredict({ silent: true });
    const interval = setInterval(() => {
      captureWebcamAndPredict({ silent: true });
    }, 900);
    return () => clearInterval(interval);
  }, [mode, isStreaming, autoTrackLive, isCapturedFrozen, captureWebcamAndPredict]);

  const startCamera = async () => {
    setErrorMessage(null);
    liveDetectionsRef.current = [];
    capturedCanvasRef.current = null;
    setIsCapturedFrozen(false);
    if (!window.isSecureContext && !['localhost', '127.0.0.1'].includes(window.location.hostname)) {
      setErrorMessage('Webcam access requires HTTPS (secure context).');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setIsStreaming(true);
      }
    } catch (err) {
      setErrorMessage(`Camera unavailable: ${err.message}`);
    }
  };

  const stopRtsp = useCallback(() => {
    if (rtspAbortRef.current) {
      rtspAbortRef.current.abort();
      rtspAbortRef.current = null;
    }
    setRtspActive(false);
    stopScanFeedback();
  }, [stopScanFeedback]);

  const startRtsp = async () => {
    if (!rtspUrl.trim().startsWith('rtsp://')) {
      setErrorMessage('Enter a valid rtsp:// stream URL.');
      return;
    }
    stopRtsp();
    const controller = new AbortController();
    rtspAbortRef.current = controller;
    setRtspActive(true);
    setRtspEvents([]);
    startScanFeedback('Connecting to RTSP stream...');

    try {
      await streamRtspPredictions(rtspUrl.trim(), {
        conf,
        iou,
        signal: controller.signal,
        onEvent: (evt) => {
          stopScanFeedback();
          setRtspEvents((prev) => [evt, ...prev].slice(0, 12));
        },
      });
    } catch (err) {
      if (err.name !== 'AbortError') {
        setErrorMessage(err.message || 'RTSP stream disconnected.');
      }
    } finally {
      setRtspActive(false);
      stopScanFeedback();
    }
  };

  const switchMode = (nextMode) => {
    if (isStreaming) stopCamera();
    if (rtspActive) stopRtsp();
    setErrorMessage(null);
    setMode(nextMode);
    setMenuOpen(false);
  };

  const handleSaveConfig = (e) => {
    e.preventDefault();
    saveApiConfig({ apiKey: modalKey, endpointUrl: modalUrl });
    setShowKeyModal(false);
    checkCloudHealth().then((res) => setCloudOnline(res.online));
    if (mode === 'upload' && imageRef.current) {
      runInferenceOnCurrentImage(imageRef.current, currentFile);
    }
  };

  const handleResetConfig = () => {
    resetApiConfig();
    const cfg = getApiConfig();
    setModalKey(cfg.apiKey);
    setModalUrl(cfg.endpointUrl);
    setShowKeyModal(false);
  };

  const rawEmmaCount = resultData?.emmaDetections?.length ?? 0;
  const emmaCount = singleTargetOnly ? Math.min(1, rawEmmaCount) : rawEmmaCount;
  const topConf = resultData?.detections?.length
    ? (Math.max(...resultData.detections.map((d) => d.confidence)) * 100).toFixed(1)
    : null;

  return (
    <div className="min-h-screen relative overflow-x-hidden flex flex-col justify-between">
      {/* Iridescent Kinetic Figure Backdrop (Exact MindAI mix-blend multiply in light mode) */}
      <div
        className="bust-backdrop pointer-events-none fixed bottom-0 left-[-4%] lg:left-[4%] w-[360px] sm:w-[460px] lg:w-[540px] aspect-[1049/1032] opacity-85 z-0 animate-bust-enter"
        aria-hidden="true"
      >
        <video
          ref={bustVideoRef}
          className="bust-video w-full h-full object-cover"
          muted
          playsInline
          loop
          preload="auto"
          disablePictureInPicture
          tabIndex={-1}
          src={BUST_VIDEO_URL}
        />
      </div>

      {/* MIND-AI EDITORIAL HEADER */}
      <header className="relative z-30 w-full max-w-[1440px] mx-auto px-5 sm:px-10 pt-5 sm:pt-7 flex items-start justify-between gap-4">
        {/* Left: Burger (mobile) + Two-Column Navigation */}
        <div className="relative flex items-start gap-8">
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            className="md:hidden mind-circle-btn w-11 h-11 cursor-pointer"
            aria-label="Menu"
            aria-expanded={menuOpen}
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current">
              <rect x="3" y="8.4" width="18" height="1.7" rx=".85" />
              <rect x="3" y="13.9" width="18" height="1.7" rx=".85" />
            </svg>
          </button>

          <nav
            className={`${
              menuOpen
                ? 'flex absolute top-14 left-0 mind-popover p-5 rounded-3xl shadow-xl z-40'
                : 'hidden md:flex'
            } gap-10 lg:gap-14 text-[14px] leading-[1.5] tracking-[-0.01em]`}
            aria-label="Primary"
          >
            <ul className="space-y-0.5 whitespace-nowrap">
              <li>
                <button
                  onClick={() => switchMode('upload')}
                  className={`block hover:opacity-60 transition cursor-pointer ${
                    mode === 'upload' ? 'font-bold underline underline-offset-4' : 'opacity-80'
                  }`}
                >
                  Detect
                </button>
              </li>
              <li>
                <button
                  onClick={() => switchMode('webcam')}
                  className={`block hover:opacity-60 transition cursor-pointer ${
                    mode === 'webcam' ? 'font-bold underline underline-offset-4' : 'opacity-80'
                  }`}
                >
                  Camera
                </button>
              </li>
              <li>
                <button
                  onClick={() => switchMode('rtsp')}
                  className={`block hover:opacity-60 transition cursor-pointer ${
                    mode === 'rtsp' ? 'font-bold underline underline-offset-4' : 'opacity-80'
                  }`}
                >
                  RTSP
                </button>
              </li>
            </ul>

            <ul className="space-y-0.5 whitespace-nowrap">
              <li>
                <a
                  href="https://platform.ultralytics.com/embed/manuel-2/datasets/emmafacial"
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 font-bold hover:opacity-60 transition"
                >
                  <span>Dataset</span>
                  <ExternalLink className="w-3 h-3 opacity-75" />
                </a>
              </li>
              <li>
                <button
                  onClick={() => {
                    setShowKeyModal(true);
                    setMenuOpen(false);
                  }}
                  className="block opacity-80 hover:opacity-60 transition cursor-pointer"
                >
                  API Config
                </button>
              </li>
              <li>
                <button
                  onClick={() => {
                    setShowParamsDrawer((v) => !v);
                    setMenuOpen(false);
                  }}
                  className="block opacity-80 hover:opacity-60 transition cursor-pointer"
                >
                  Params
                </button>
              </li>
            </ul>
          </nav>
        </div>

        {/* Center: MindAI Geometric Logo Mark */}
        <div className="flex flex-col items-center select-none">
          <svg
            className="w-12 h-8 text-current"
            viewBox="0 0 60 38"
            xmlns="http://www.w3.org/2000/svg"
            role="img"
            aria-label="Emma Vision"
          >
            <path
              d="M27.40 34.52 C27.59 34.43 27.80 34.24 27.87 34.10 C28.07 33.71 28.05 21.22 27.86 20.75 C27.57 20.06 27.67 20.07 23.23 20.18 C20.54 20.24 19.15 20.31 18.95 20.39 C18.00 20.77 17.83 21.72 18.57 22.46 C19.24 23.13 19.43 23.20 20.66 23.20 C21.27 23.20 22.02 23.15 22.31 23.08 C22.61 23.02 23.05 22.96 23.29 22.96 C23.65 22.96 23.77 23.01 24.01 23.27 C24.40 23.71 24.48 24.21 24.24 24.78 C24.13 25.03 23.92 25.32 23.77 25.44 C23.51 25.63 23.37 25.65 22.32 25.62 C18.00 25.51 16.98 25.24 15.55 23.83 C14.47 22.77 14.01 22.03 13.69 20.80 C13.36 19.56 13.38 18.26 13.73 16.95 C13.88 16.41 14.08 15.84 14.18 15.69 C15.55 13.60 16.89 12.64 18.81 12.41 C19.27 12.35 20.52 12.30 21.58 12.29 C23.22 12.28 23.54 12.30 23.76 12.44 C24.13 12.69 24.40 13.19 24.40 13.64 C24.40 13.95 24.33 14.09 24.00 14.42 L23.61 14.82 L22.38 14.73 C21.70 14.69 20.74 14.65 20.23 14.65 C19.37 14.65 19.30 14.67 18.88 14.96 C18.30 15.39 18.06 15.82 18.06 16.46 C18.06 17.02 18.24 17.39 18.66 17.67 C18.89 17.82 19.37 17.84 23.08 17.86 C27.68 17.89 27.59 17.90 27.85 17.27 C28.03 16.82 28.00 9.86 27.81 9.52 C27.55 9.03 27.29 9.00 23.23 9.00 C18.23 9.00 17.31 9.11 15.63 9.90 C14.14 10.60 12.78 11.84 11.88 13.32 C11.65 13.68 11.39 14.12 11.28 14.28 C11.18 14.45 10.90 15.16 10.67 15.87 L10.26 17.15 L10.25 19.05 L10.25 20.95 L10.71 22.15 C11.30 23.72 12.01 24.80 13.19 25.92 C14.16 26.85 15.03 27.42 16.22 27.92 C17.75 28.57 18.07 28.62 21.30 28.67 C24.43 28.71 24.55 28.73 24.81 29.21 C24.98 29.54 24.94 30.37 24.73 30.73 C24.38 31.33 24.05 31.42 22.35 31.35 C17.25 31.14 15.82 30.94 14.18 30.20 C12.97 29.64 11.70 28.82 10.92 28.06 C10.17 27.35 9.14 26.05 8.79 25.40 C8.63 25.10 8.40 24.70 8.28 24.51 C8.08 24.19 7.97 23.93 7.32 22.15 C7.08 21.51 7.06 21.29 7.02 19.48 C7.00 18.32 7.03 17.16 7.09 16.66 C7.24 15.53 8.00 13.33 8.52 12.50 C8.75 12.14 9.04 11.68 9.16 11.48 C9.48 10.98 10.98 9.50 11.73 8.95 C12.90 8.11 14.58 7.33 16.17 6.90 C18.15 6.36 19.12 6.28 23.42 6.31 C26.76 6.33 27.11 6.32 27.35 6.16 C27.71 5.92 27.90 5.43 27.90 4.73 C27.90 4.00 27.66 3.51 27.20 3.27 C26.87 3.10 26.51 3.09 22.00 3.13 C16.65 3.18 16.94 3.15 14.65 3.89 C13.26 4.35 11.68 5.08 10.82 5.68 C9.15 6.85 7.54 8.28 6.97 9.10 C6.80 9.35 6.53 9.70 6.37 9.89 C6.21 10.08 6.01 10.38 5.94 10.56 C5.86 10.74 5.62 11.17 5.41 11.50 C5.19 11.84 4.98 12.25 4.94 12.43 C4.91 12.61 4.70 13.18 4.49 13.70 C3.89 15.20 3.75 16.11 3.76 18.50 C3.77 20.71 3.97 22.65 4.29 23.55 C4.39 23.82 4.62 24.46 4.79 24.95 C4.96 25.45 5.23 26.03 5.39 26.25 C5.54 26.47 5.78 26.85 5.90 27.10 C6.54 28.35 8.93 30.70 11.06 32.16 C11.98 32.79 13.97 33.64 15.12 33.89 C15.63 34.00 16.43 34.19 16.90 34.31 C17.69 34.51 18.07 34.53 22.15 34.59 C24.57 34.63 26.66 34.67 26.80 34.68 C26.94 34.69 27.21 34.62 27.40 34.52 Z M39.85 34.57 C41.79 34.53 42.01 34.51 42.75 34.27 C43.19 34.13 43.91 33.92 44.35 33.81 C45.85 33.44 48.12 32.22 49.58 31.01 C50.26 30.44 51.75 28.79 52.38 27.91 C52.61 27.58 52.94 27.03 53.10 26.68 C53.26 26.33 53.48 25.91 53.60 25.75 C53.71 25.59 53.90 25.13 54.01 24.75 C54.12 24.37 54.37 23.60 54.56 23.04 C55.00 21.73 55.14 20.47 55.06 18.57 C54.98 16.69 54.86 15.91 54.44 14.64 C54.25 14.08 54.10 13.53 54.10 13.42 C54.10 13.31 53.94 12.91 53.74 12.54 C53.54 12.16 53.25 11.60 53.10 11.28 C52.94 10.97 52.68 10.57 52.52 10.38 C52.36 10.20 52.10 9.85 51.93 9.60 C51.57 9.07 49.89 7.40 49.10 6.78 C48.22 6.09 47.07 5.35 46.46 5.07 C46.15 4.92 45.77 4.72 45.61 4.61 C45.23 4.33 42.40 3.41 41.61 3.30 C41.25 3.25 38.77 3.20 36.11 3.19 L31.27 3.16 L31.04 3.44 C30.91 3.59 30.80 3.81 30.79 3.93 C30.78 4.05 30.79 7.12 30.80 10.74 C30.81 16.61 30.83 17.37 30.97 17.61 C31.24 18.06 31.47 18.11 32.91 18.00 C34.76 17.86 37.88 17.86 38.28 18.01 C38.91 18.23 39.12 19.22 38.65 19.79 C38.21 20.30 37.96 20.33 34.96 20.24 C31.19 20.12 31.35 20.11 31.02 20.43 L30.75 20.70 L30.75 24.50 C30.75 28.22 30.75 28.30 30.96 28.50 C31.08 28.62 31.32 28.74 31.51 28.78 C31.70 28.82 33.83 28.82 36.25 28.79 C41.10 28.72 41.24 28.71 42.96 28.04 C43.47 27.85 44.20 27.46 44.60 27.19 C45.53 26.54 46.71 25.32 47.16 24.55 C47.35 24.22 47.60 23.81 47.71 23.63 C47.97 23.22 48.56 20.60 48.64 19.45 C48.73 18.33 48.59 17.19 48.19 15.73 C47.93 14.78 47.78 14.46 47.20 13.58 C46.51 12.52 45.30 11.25 44.38 10.62 C44.12 10.44 43.51 10.11 43.03 9.89 C41.82 9.33 40.86 9.20 37.55 9.14 C36.02 9.11 34.73 9.04 34.57 8.98 C34.18 8.83 33.98 8.38 33.98 7.65 C33.98 6.97 34.17 6.48 34.53 6.28 C34.79 6.13 41.30 6.15 42.20 6.31 C43.06 6.45 44.86 7.21 45.81 7.83 C47.22 8.74 49.27 10.89 50.06 12.30 C50.23 12.60 50.48 13.05 50.63 13.30 C51.03 14.01 51.78 16.36 51.91 17.35 C51.98 17.88 52.01 18.91 51.98 19.90 C51.94 21.37 51.90 21.63 51.66 22.30 C51.51 22.71 51.28 23.39 51.15 23.80 C51.01 24.21 50.74 24.78 50.55 25.07 C50.36 25.36 50.04 25.85 49.84 26.16 C49.37 26.86 48.07 28.18 47.04 29.00 C46.05 29.78 44.20 30.70 42.85 31.07 L41.85 31.34 L36.60 31.37 C31.66 31.39 31.34 31.41 31.10 31.58 C30.35 32.14 30.47 34.15 31.27 34.55 C31.46 34.65 34.38 34.65 39.85 34.57 Z M34.63 25.50 C34.04 25.15 33.97 24.03 34.51 23.54 C34.70 23.37 34.94 23.35 37.14 23.30 C39.37 23.25 39.58 23.23 39.95 23.03 C40.49 22.74 40.86 22.33 41.04 21.83 C41.31 21.07 41.43 19.82 41.37 18.56 C41.26 16.44 40.94 15.71 39.85 15.15 L39.26 14.85 L37.02 14.83 C34.55 14.80 34.45 14.78 34.14 14.18 C33.91 13.73 33.99 12.88 34.30 12.55 C34.43 12.42 34.67 12.26 34.84 12.20 C35.23 12.07 40.57 12.25 41.13 12.40 C42.07 12.67 43.39 13.73 44.30 14.95 C44.93 15.78 45.07 16.09 45.26 17.07 C45.53 18.52 45.38 21.05 44.94 22.08 C44.72 22.62 43.83 23.74 43.20 24.30 C42.05 25.29 41.45 25.44 37.88 25.60 C34.95 25.73 35.00 25.73 34.63 25.50 Z"
              fill="currentColor"
              fillRule="evenodd"
            />
          </svg>
          <span className="text-[10px] font-mono tracking-[0.22em] uppercase opacity-55 mt-0.5">
            EMMA VISION
          </span>
        </div>

        {/* Right: Cloud Run Pill + MindAI Moon & Mode Ring Toggle */}
        <div className="flex items-center gap-3">
          <div
            className="hidden sm:flex items-center gap-2 mind-glass px-3 py-1.5 rounded-full text-xs"
            title="Ultralytics Cloud Run Endpoint Status"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                cloudOnline === true
                  ? 'bg-emerald-600 animate-pulse-ring'
                  : cloudOnline === false
                  ? 'bg-rose-600'
                  : 'bg-amber-500'
              }`}
            />
            <span className="font-mono text-[11px]">
              {cloudOnline === true
                ? 'Cloud Active'
                : cloudOnline === false
                ? 'Offline'
                : 'Checking'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            className="flex items-center gap-2 hover:opacity-70 transition cursor-pointer"
            title={`Switch to ${theme === 'light' ? 'Dark' : 'Light Lavender'} Mode`}
            aria-label="Toggle Light / Dark Appearance"
          >
            <svg className="w-4 h-4 fill-current" viewBox="0 0 21 22" aria-hidden="true">
              <path
                d="M9.71 20.24 C12.47 19.82 14.94 18.02 16.40 15.36 C17.01 14.25 17.16 13.82 17.37 12.50 C17.53 11.50 17.53 10.75 17.37 9.75 C17.17 8.49 16.93 7.71 16.57 7.16 C16.40 6.89 16.16 6.48 16.05 6.27 C15.94 6.05 15.58 5.54 15.25 5.12 C13.81 3.35 11.91 2.23 11.63 3.02 C11.56 3.22 11.64 3.42 12.19 4.54 C12.91 6.00 13.00 6.40 13.00 8.12 C13.00 9.45 12.89 10.00 12.39 11.35 C12.04 12.27 11.81 12.74 11.37 13.38 C10.35 14.90 8.83 16.25 7.23 17.05 C6.28 17.53 5.73 17.67 4.75 17.67 C3.52 17.67 3.17 17.82 3.17 18.36 C3.17 18.88 3.88 19.31 5.71 19.87 C7.44 20.41 8.11 20.48 9.71 20.24 Z"
                fillRule="evenodd"
              />
            </svg>
            <svg className="w-8 h-8 fill-current" viewBox="0 0 38 38" aria-hidden="true">
              <path
                fillRule="evenodd"
                d="M19 .25A18.75 18.75 0 1 1 19 37.75 18.75 18.75 0 1 1 19 .25Z M19 13A6 6 0 1 0 19 25 6 6 0 1 0 19 13Z"
              />
            </svg>
          </button>
        </div>
      </header>

      {/* MAIN AIRY EDITORIAL + DETECTION WORKSPACE */}
      <main className="relative z-10 w-full max-w-[1440px] mx-auto px-5 sm:px-10 py-6 sm:py-8 flex-1 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* LEFT EDITORIAL ZONE (Clean Typography + Minimal Status Pills) */}
          <div className="lg:col-span-5 space-y-6 animate-hero-rise">
            <div className="space-y-4">
              <h1 className="text-[38px] sm:text-[46px] xl:text-[54px] leading-[1.12] tracking-[0.01em] font-normal">
                Where Neural <br />
                Vision Meets{' '}
                <span
                  className="font-bold"
                  style={{ WebkitTextStroke: '0.7px currentColor', paintOrder: 'stroke fill' }}
                >
                  Identity
                </span>
              </h1>

              <p className="text-[17px] sm:text-[19px] leading-[1.45] opacity-85 max-w-md">
                Emma Vision is a new way to interact with technology — a{' '}
                <span
                  className="font-semibold"
                  style={{ WebkitTextStroke: '0.25px currentColor' }}
                >
                  cognitive
                </span>{' '}
                system that isolates Emma in real time.
              </p>
            </div>

            {/* Clean Hairline Status & Crop Row (Light & Airy) */}
            <div className="flex flex-wrap items-center gap-2.5">
              {emmaCount > 0 ? (
                <span className="inline-flex items-center gap-1.5 mind-glass px-3.5 py-1.5 rounded-full text-xs font-semibold text-[#002aff]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Emma Identified</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 mind-glass px-3.5 py-1.5 rounded-full text-xs opacity-75">
                  <XCircle className="w-3.5 h-3.5 opacity-60" />
                  <span>{resultData ? 'No Target Detected' : 'Awaiting Scan'}</span>
                </span>
              )}

              {topConf && (
                <span className="mind-glass px-3.5 py-1.5 rounded-full text-xs font-mono">
                  {topConf}% Match
                </span>
              )}

              {resultData?.speed && (
                <span className="mind-glass px-3.5 py-1.5 rounded-full text-xs font-mono opacity-80">
                  {resultData.speed.inference.toFixed(0)}ms GPU
                </span>
              )}
            </div>

            {/* Minimal Extracted Crop Chip */}
            {faceCrops.length > 0 && (
              <div className="flex items-center gap-3 flex-wrap pt-1">
                {faceCrops.map((crop) => (
                  <div
                    key={crop.id}
                    className="mind-panel rounded-full p-1.5 pr-4 flex items-center gap-2.5 shadow-sm"
                  >
                    <img
                      src={crop.src}
                      alt={crop.name}
                      className="w-9 h-9 rounded-full object-cover border border-black/15"
                    />
                    <div className="leading-tight">
                      <div className="text-xs font-bold text-[#002aff]">{crop.name}</div>
                      <div className="text-[11px] font-mono opacity-70">{crop.confidence}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* RIGHT DETECTION STAGE (Clean Frosted Glass Container) */}
          <section className="lg:col-span-7 mind-panel rounded-[26px] p-4 sm:p-6 shadow-xl space-y-4 animate-hero-rise">
            {/* Mode Pills + Quick Presets */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  { id: 'upload', label: 'Upload', icon: Upload },
                  { id: 'webcam', label: 'Camera', icon: Camera },
                  { id: 'rtsp', label: 'RTSP', icon: Radio },
                ].map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    onClick={() => switchMode(id)}
                    className={`flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium transition cursor-pointer ${
                      mode === id ? 'mind-cta shadow-sm' : 'mind-tag opacity-80'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              {mode === 'upload' && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {SAMPLE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      onClick={() => handleSelectPreset(preset.url)}
                      className={`px-3.5 py-1.5 text-[11px] font-medium transition cursor-pointer ${
                        !currentFile && imageSrc === preset.url
                          ? 'mind-tag-active rounded-full'
                          : 'mind-tag opacity-80'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Canvas / Camera / RTSP Frame */}
            {mode !== 'rtsp' ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (mode === 'upload' && e.dataTransfer.files?.[0]) {
                    handleFileSelect(e.dataTransfer.files[0]);
                  }
                }}
                className={`relative bg-black/90 rounded-2xl overflow-hidden aspect-video flex items-center justify-center border transition ${
                  isDragging
                    ? 'border-[#002aff] ring-2 ring-[#002aff]/30'
                    : 'border-black/15'
                }`}
              >
                {mode === 'upload' && (
                  <>
                    <img ref={imageRef} src={imageSrc} alt="Source" className="hidden" />
                    <canvas ref={canvasRef} className="w-full h-full object-contain" />
                  </>
                )}

                {mode === 'webcam' && (
                  <>
                    <video ref={videoRef} playsInline muted className="hidden" />
                    <canvas
                      ref={canvasRef}
                      className={`w-full h-full object-contain ${isStreaming ? '' : 'hidden'}`}
                    />
                    {!isStreaming && (
                      <div className="text-center p-6 space-y-3 text-white">
                        <div className="w-12 h-12 mx-auto rounded-full bg-white/10 border border-white/20 flex items-center justify-center">
                          <Camera className="w-5 h-5" />
                        </div>
                        <p className="text-xs text-white/75 max-w-xs mx-auto">
                          Turn on your webcam to capture frames and run Ultralytics Cloud detection.
                        </p>
                        <button
                          onClick={startCamera}
                          className="px-5 py-2.5 rounded-full bg-white text-black hover:bg-white/90 text-xs font-semibold transition cursor-pointer"
                        >
                          Start Camera
                        </button>
                      </div>
                    )}
                  </>
                )}

                {/* Continuous GPU-Composited Scanning Laser Overlay */}
                {isScanning && (
                  <div className="absolute inset-0 pointer-events-none overflow-hidden z-20 bg-black/25 backdrop-blur-[1px]">
                    <div className="w-full h-1 bg-gradient-to-r from-transparent via-[#002aff] to-transparent animate-scan-sweep shadow-[0_0_20px_#002aff]" />
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div className="mind-popover px-4 py-2 rounded-full flex items-center gap-2 text-xs font-mono shadow-lg">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#002aff]" />
                        <span>{scanLabel}</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* RTSP Stream Panel */
              <div className="mind-glass rounded-2xl p-4 sm:p-5 space-y-3">
                <label className="block text-xs font-semibold">RTSP Camera Stream URL</label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={rtspUrl}
                    onChange={(e) => setRtspUrl(e.target.value)}
                    placeholder="rtsp://user:password@camera.example.com:554/stream"
                    className="flex-1 px-3.5 py-2 rounded-full mind-glass text-xs font-mono focus:outline-none"
                  />
                  {!rtspActive ? (
                    <button
                      onClick={startRtsp}
                      className="px-5 py-2 mind-cta text-xs font-semibold cursor-pointer shrink-0"
                    >
                      Connect Stream
                    </button>
                  ) : (
                    <button
                      onClick={stopRtsp}
                      className="px-5 py-2 rounded-full bg-rose-600 text-white text-xs font-semibold cursor-pointer shrink-0"
                    >
                      Disconnect
                    </button>
                  )}
                </div>
                <p className="text-[11px] opacity-65">
                  Streams live SSE events (`Accept: text/event-stream`). Each Cloud Run response ends after 5 minutes.
                </p>
                <div className="max-h-56 overflow-y-auto space-y-1.5 font-mono text-[11px] bg-black/85 text-blue-300 p-3 rounded-xl">
                  {rtspEvents.length === 0 ? (
                    <div className="opacity-60">Waiting for RTSP stream events...</div>
                  ) : (
                    rtspEvents.map((ev, i) => (
                      <div key={i} className="truncate">
                        {JSON.stringify(ev)}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Error Alert */}
            {errorMessage && (
              <div className="p-3 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-xs flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Action Buttons */}
            {mode === 'upload' && (
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => e.target.files?.[0] && handleFileSelect(e.target.files[0])}
                  className="hidden"
                />
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isScanning}
                  className="flex-1 py-2.5 px-5 mind-tag text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-4 h-4" />
                  <span>Choose Photo from Device</span>
                </button>
                <button
                  onClick={() => runInferenceOnCurrentImage(imageRef.current, currentFile)}
                  disabled={isScanning}
                  className="sm:w-48 py-2.5 px-5 mind-cta text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Zap className="w-4 h-4" />
                  <span>Run Detection</span>
                </button>
              </div>
            )}

            {mode === 'webcam' && isStreaming && (
              <div className="flex flex-col sm:flex-row gap-2.5">
                {!isCapturedFrozen ? (
                  <>
                    <button
                      onClick={() => setAutoTrackLive((v) => !v)}
                      className={`py-2.5 px-4 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition ${
                        autoTrackLive ? 'mind-tag-active rounded-full' : 'mind-tag opacity-85'
                      }`}
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>{autoTrackLive ? 'Live Box: ON' : 'Live Box: OFF'}</span>
                    </button>
                    <button
                      onClick={() => captureWebcamAndPredict({ silent: false })}
                      disabled={isScanning}
                      className="flex-1 py-2.5 px-5 mind-cta text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <Camera className="w-4 h-4" />
                      <span>Capture & Detect Emma</span>
                    </button>
                  </>
                ) : (
                  <button
                    onClick={resumeLiveCamera}
                    className="flex-1 py-2.5 px-5 mind-cta text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>Resume Live Camera</span>
                  </button>
                )}
                <button
                  onClick={stopCamera}
                  className="py-2.5 px-5 rounded-full bg-rose-600/15 border border-rose-500/40 text-rose-700 dark:text-rose-300 text-xs font-semibold transition cursor-pointer"
                >
                  Stop Camera
                </button>
              </div>
            )}
          </section>
        </div>
      </main>

      {/* COLLAPSIBLE CALIBRATION DRAWER (Cleanly opened by bottom-left sun circle or Params nav) */}
      {showParamsDrawer && (
        <div className="fixed bottom-16 left-5 sm:left-10 z-40 w-[calc(100vw-2.5rem)] max-w-xs mind-popover rounded-3xl p-5 shadow-2xl space-y-3.5 animate-hero-rise">
          <div className="flex items-center justify-between border-b border-black/10 pb-2.5">
            <div className="flex items-center gap-2 text-xs font-bold">
              <Sliders className="w-3.5 h-3.5 text-[#002aff]" />
              <span>Inference Parameters</span>
            </div>
            <button
              onClick={() => setShowParamsDrawer(false)}
              className="opacity-65 hover:opacity-100 cursor-pointer"
              aria-label="Close parameters"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="opacity-75">Confidence (`conf`)</span>
                <span className="font-mono font-semibold text-[#002aff]">{conf.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min="0.10"
                max="0.90"
                step="0.05"
                value={conf}
                onChange={(e) => setConf(parseFloat(e.target.value))}
                className="w-full accent-[#002aff] cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="opacity-75">IoU / NMS (`iou`)</span>
                <span className="font-mono font-semibold text-[#002aff]">{iou.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min="0.10"
                max="0.90"
                step="0.05"
                value={iou}
                onChange={(e) => setIou(parseFloat(e.target.value))}
                className="w-full accent-[#002aff] cursor-pointer"
              />
            </div>

            <label className="flex items-center justify-between text-xs cursor-pointer select-none pt-1">
              <span className="opacity-85">Single-Target Lock (Top Emma)</span>
              <input
                type="checkbox"
                checked={singleTargetOnly}
                onChange={(e) => setSingleTargetOnly(e.target.checked)}
                className="w-4 h-4 accent-[#002aff] rounded cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between text-xs cursor-pointer select-none">
              <span className="opacity-85">Show Confidence % on Box</span>
              <input
                type="checkbox"
                checked={showConfidencePct}
                onChange={(e) => setShowConfidencePct(e.target.checked)}
                className="w-4 h-4 accent-[#002aff] rounded cursor-pointer"
              />
            </label>
          </div>

          {resultData?.speed && (
            <div className="pt-2.5 border-t border-black/10 grid grid-cols-3 gap-1.5 text-center font-mono text-[10px]">
              <div className="mind-glass rounded-xl p-1.5">
                <div className="opacity-55">PRE</div>
                <div>{resultData.speed.preprocess.toFixed(1)}ms</div>
              </div>
              <div className="mind-glass rounded-xl p-1.5">
                <div className="opacity-55">INFER</div>
                <div className="text-[#002aff] font-bold">{resultData.speed.inference.toFixed(1)}ms</div>
              </div>
              <div className="mind-glass rounded-xl p-1.5">
                <div className="opacity-55">ROUND</div>
                <div>{resultData.totalLatencyMs}ms</div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MIND-AI BOTTOM INSTRUMENTS BAR */}
      <footer className="relative z-20 w-full max-w-[1440px] mx-auto px-5 sm:px-10 pb-5 pt-2 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          {/* MindAI Circular Brightness / Parameters Trigger */}
          <button
            type="button"
            onClick={() => setShowParamsDrawer((v) => !v)}
            className="mind-circle-btn w-10 h-10 cursor-pointer"
            title="Calibration Parameters"
            aria-label="Open calibration parameters"
          >
            <svg viewBox="0 0 26 26" className="w-5 h-5" aria-hidden="true">
              <circle cx="13" cy="13" r="7.5" fill="none" stroke="currentColor" strokeWidth="2" />
              <g fill="currentColor">
                <circle cx="13" cy="1.2" r="1.3" />
                <circle cx="18.9" cy="2.781" r="1.3" />
                <circle cx="23.219" cy="7.1" r="1.3" />
                <circle cx="24.8" cy="13" r="1.3" />
                <circle cx="23.219" cy="18.9" r="1.3" />
                <circle cx="18.9" cy="23.219" r="1.3" />
                <circle cx="13" cy="24.8" r="1.3" />
                <circle cx="7.1" cy="23.219" r="1.3" />
                <circle cx="2.781" cy="18.9" r="1.3" />
                <circle cx="1.2" cy="13" r="1.3" />
                <circle cx="2.781" cy="7.1" r="1.3" />
                <circle cx="7.1" cy="2.781" r="1.3" />
              </g>
            </svg>
          </button>

          <button
            type="button"
            onClick={() => setShowKeyModal(true)}
            className="mind-tag px-3.5 h-8 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>API Config</span>
          </button>
        </div>

        {/* MindAI Three Signature Oval Pills */}
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <button
            onClick={() => switchMode('upload')}
            className="mind-tag px-5 h-8 text-xs font-medium cursor-pointer"
          >
            Vision
          </button>
          <button
            onClick={() => switchMode('webcam')}
            className="mind-tag px-5 h-8 text-xs font-medium cursor-pointer"
          >
            Identity
          </button>
          <button
            onClick={() => switchMode('rtsp')}
            className="mind-tag px-5 h-8 text-xs font-medium cursor-pointer"
          >
            Stream
          </button>
        </div>
      </footer>

      {/* API Configuration Modal */}
      {showKeyModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setShowKeyModal(false)}
        >
          <div className="w-full max-w-md mind-popover rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-black/10 pb-3">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#002aff]" />
                <h2 className="text-sm font-bold">Ultralytics Cloud Run Config</h2>
              </div>
              <button
                onClick={() => setShowKeyModal(false)}
                className="opacity-65 hover:opacity-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveConfig} className="space-y-3">
              <div>
                <label className="block text-xs opacity-75 mb-1">Deployment URL</label>
                <input
                  type="url"
                  value={modalUrl}
                  onChange={(e) => setModalUrl(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl mind-glass text-xs font-mono focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs opacity-75 mb-1">Ultralytics API Key</label>
                <div className="relative">
                  <input
                    type={showKeyText ? 'text' : 'password'}
                    value={modalKey}
                    onChange={(e) => setModalKey(e.target.value)}
                    className="w-full pl-3.5 pr-9 py-2 rounded-xl mind-glass text-xs font-mono focus:outline-none"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowKeyText(!showKeyText)}
                    className="absolute right-2.5 top-2 opacity-65 hover:opacity-100 cursor-pointer"
                  >
                    {showKeyText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 gap-2">
                <button
                  type="button"
                  onClick={handleResetConfig}
                  className="px-4 py-2 mind-tag text-xs cursor-pointer"
                >
                  Reset Default
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 mind-cta text-xs font-semibold cursor-pointer"
                >
                  Save & Re-Verify
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

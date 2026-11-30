/**
 * Ultralytics Cloud Run Inference Client
 * Based on Juice-box-coder/assignment-1-classification (3_Biometric_Identity_Verification_Face_Recognition)
 * Wired to user's dedicated Ultralytics Cloud Run deployment.
 */

export const DEFAULT_ENDPOINT_URL =
  import.meta.env.VITE_ULTRALYTICS_ENDPOINT_URL ||
  'https://predict-6b0cb05ab20c0a494a943950-dproatj77a-zf.a.run.app';

export const DEFAULT_API_KEY =
  import.meta.env.VITE_ULTRALYTICS_API_KEY || '';

const STORAGE_KEY_API = 'emma_ultralytics_api_key';
const STORAGE_KEY_URL = 'emma_ultralytics_endpoint_url';

export function getApiConfig() {
  const storedKey = (localStorage.getItem(STORAGE_KEY_API) || '')
    .trim()
    .replace(/^Bearer\s+/i, '')
    .replace(/['"]/g, '');
  const storedUrl = (localStorage.getItem(STORAGE_KEY_URL) || '')
    .trim()
    .replace(/\/+$/, '');

  return {
    apiKey: storedKey.length >= 10 ? storedKey : DEFAULT_API_KEY,
    endpointUrl: storedUrl.startsWith('http') ? storedUrl : DEFAULT_ENDPOINT_URL,
  };
}

export function saveApiConfig({ apiKey, endpointUrl }) {
  if (apiKey !== undefined) {
    const cleanKey = apiKey.trim().replace(/^Bearer\s+/i, '').replace(/['"]/g, '');
    if (cleanKey) localStorage.setItem(STORAGE_KEY_API, cleanKey);
    else localStorage.removeItem(STORAGE_KEY_API);
  }
  if (endpointUrl !== undefined) {
    const cleanUrl = endpointUrl.trim().replace(/\/+$/, '');
    if (cleanUrl) localStorage.setItem(STORAGE_KEY_URL, cleanUrl);
    else localStorage.removeItem(STORAGE_KEY_URL);
  }
}

export function resetApiConfig() {
  localStorage.removeItem(STORAGE_KEY_API);
  localStorage.removeItem(STORAGE_KEY_URL);
}

/**
 * Ping the Cloud Run deployment to verify availability
 */
export async function checkCloudHealth() {
  const { endpointUrl } = getApiConfig();
  try {
    const res = await fetch(endpointUrl, { method: 'GET' });
    return { online: res.status < 500, status: res.status };
  } catch (err) {
    return { online: false, error: err.message };
  }
}

/**
 * Run real Ultralytics Cloud Run /predict inference on an image File or Blob.
 * Never fabricates or simulates boxes on failure.
 */
export async function predictImageBlob(
  fileOrBlob,
  { conf = 0.25, iou = 0.5, imgsz = 640, naturalWidth, naturalHeight } = {}
) {
  const { apiKey, endpointUrl } = getApiConfig();

  if (!apiKey || apiKey.length < 6) {
    throw new Error('Missing Ultralytics API key. Click "API Config" in the top bar.');
  }

  const formData = new FormData();
  const fileName = fileOrBlob.name || 'capture.jpg';
  formData.append('file', fileOrBlob, fileName);
  formData.append('conf', String(conf));
  formData.append('iou', String(iou));
  formData.append('imgsz', String(imgsz));

  const t0 = performance.now();
  const res = await fetch(`${endpointUrl}/predict`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: formData,
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error(`Authentication failed (HTTP ${res.status}). Check your Ultralytics API key.`);
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Cloud Run returned HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ''}`);
  }

  const rawJson = await res.json();
  const totalLatencyMs = Math.round(performance.now() - t0);
  const imageRes = rawJson?.images?.[0] ?? { results: [] };

  // Scale bounding boxes from model shape [H, W] to actual image natural dimensions
  let scaleX = 1;
  let scaleY = 1;
  if (
    naturalWidth &&
    naturalHeight &&
    Array.isArray(imageRes.shape) &&
    imageRes.shape.length >= 2 &&
    imageRes.shape[1] > 0 &&
    imageRes.shape[0] > 0
  ) {
    scaleX = naturalWidth / imageRes.shape[1];
    scaleY = naturalHeight / imageRes.shape[0];
  }

  const detections = (imageRes.results || []).map((r, idx) => {
    const box = r.box
      ? {
          x1: r.box.x1 * scaleX,
          y1: r.box.y1 * scaleY,
          x2: r.box.x2 * scaleX,
          y2: r.box.y2 * scaleY,
        }
      : null;

    const label = r.name || `class_${r.class ?? 0}`;
    const isEmma = label.toLowerCase().includes('emma');

    return {
      id: `${label}-${idx}`,
      name: label,
      classId: r.class ?? 0,
      confidence: r.confidence ?? 0,
      isEmma,
      box,
    };
  });

  return {
    detections,
    emmaDetections: detections.filter((d) => d.isEmma),
    speed: imageRes.speed || null,
    shape: imageRes.shape || null,
    metadata: rawJson.metadata || null,
    totalLatencyMs,
    rawJson,
  };
}

/**
 * Stream SSE detections from an RTSP camera URL via Ultralytics Cloud Run /predict
 */
export async function streamRtspPredictions(rtspUrl, { conf = 0.25, iou = 0.5, onEvent, signal }) {
  const { apiKey, endpointUrl } = getApiConfig();
  const formData = new FormData();
  formData.append('source', rtspUrl);
  formData.append('conf', String(conf));
  formData.append('iou', String(iou));

  const res = await fetch(`${endpointUrl}/predict`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'text/event-stream',
    },
    body: formData,
    signal,
  });

  if (!res.ok) {
    throw new Error(`RTSP stream failed (HTTP ${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (line.startsWith('data:')) {
        const payload = line.slice(5).trim();
        if (!payload) continue;
        try {
          onEvent(JSON.parse(payload));
        } catch {
          // ignore non-JSON heartbeat
        }
      }
    }
  }
}

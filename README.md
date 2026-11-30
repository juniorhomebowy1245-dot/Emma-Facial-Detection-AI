# EMMA // VISION — Ultralytics Facial Detection Web App

A light-first editorial biometric vision web application built with **React**, **Vite**, and **Tailwind CSS**, wired directly to an **Ultralytics Cloud Run** YOLOv8 endpoint trained on the `manuel-2/emmafacial` dataset.

## Features
- **Real Ultralytics Cloud Run Inference (`/predict`):** Sends image uploads, webcam frames, or RTSP stream requests with `conf` & `iou` calibration parameters and maps `[H, W]` bounding boxes cleanly onto the viewport canvas.
- **Single-Target Lock:** Calibrated default `conf = 0.50` + optional Single-Target Lock ensures only the confirmed `emma` target is boxed, isolating Emma from group scenes.
- **MindAI Editorial Light/Dark Interface:** Soft lavender (`#F6EAF2`) default light theme with a top-right toggle for obsidian dark mode, `Questrial` typography, mouse-scrubbable iridescent figure backdrop, and GPU-composited scanning feedback (`prefers-reduced-motion` aware).
- **Live Camera & RTSP Stream:** Supports browser `getUserMedia` camera capture and Server-Sent Events (`Accept: text/event-stream`) RTSP monitoring.

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure your Ultralytics API key in `.env` (see `.env.example`) or inside the in-app **API Config** modal:
   ```env
   VITE_ULTRALYTICS_ENDPOINT_URL=https://predict-6b0cb05ab20c0a494a943950-dproatj77a-zf.a.run.app
   VITE_ULTRALYTICS_API_KEY=your_ultralytics_api_key
   ```
3. Run locally:
   ```bash
   npm run dev
   ```
4. Build for production:
   ```bash
   npm run build
   ```

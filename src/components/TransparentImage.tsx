"use client";

import { useEffect, useRef } from "react";

const MAX_PROCESS_DIM = 420;
const processedImageCache = new Map<string, ImageData>();
const processedCandleCache = new Map<string, ImageData>();

function drawScaledAndCache(
  src: string,
  canvas: HTMLCanvasElement,
  cache: Map<string, ImageData>,
  processPixels: (data: Uint8ClampedArray) => void
) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;

  const cached = cache.get(src);
  if (cached) {
    canvas.width = cached.width;
    canvas.height = cached.height;
    ctx.putImageData(cached, 0, 0);
    return;
  }

  let cancelled = false;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.decoding = "async";
  img.onload = () => {
    if (cancelled) return;
    const scale = Math.min(1, MAX_PROCESS_DIM / Math.max(img.width, img.height));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));
    canvas.width = targetW;
    canvas.height = targetH;
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const imageData = ctx.getImageData(0, 0, targetW, targetH);
    processPixels(imageData.data);
    cache.set(src, imageData);
    ctx.putImageData(imageData, 0, 0);
  };
  img.src = src;

  return () => {
    cancelled = true;
  };
}

export default function TransparentImage({
  src,
  alt = "",
  style,
  className,
}: {
  src: string;
  alt?: string;
  style?: React.CSSProperties;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    return drawScaledAndCache(src, canvas, processedImageCache, (data) => {
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        if (a === 0) continue;

        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const chroma = max - min;
        const brightness = r * 0.299 + g * 0.587 + b * 0.114;

        if (chroma < 30) {
          if (brightness > 180 || brightness < 50) {
            data[i + 3] = 0;
          } else {
            const checkerboardGray = Math.abs(brightness - 204);
            if (checkerboardGray < 25) {
              data[i + 3] = 0;
            } else {
              const factor = Math.min(1, (chroma - 10) / 20);
              data[i + 3] = Math.floor(a * factor);
            }
          }
        } else if (chroma < 50) {
          const factor = (chroma - 30) / 20;
          data[i + 3] = Math.min(a, Math.floor(factor * 255));
        }
      }
    });
  }, [src]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={alt}
      className={className}
      style={{
        display: "block",
        objectFit: "contain",
        pointerEvents: "none",
        ...style,
      }}
    />
  );
}

const PREPROCESSED_CANDLE_WEBP: Record<string, string> = {
  "/candle-green.png": "/candle-green.webp",
  "/gemini-image-2.png": "/gemini-image-2.webp",
  "/gemini-image-3.png": "/gemini-image-3.webp",
};

export function TransparentCandle({ src, alt = "Candlestick visual" }: { src: string; alt?: string }) {
  const prebuiltWebp = PREPROCESSED_CANDLE_WEBP[src];
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (prebuiltWebp) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    return drawScaledAndCache(src, canvas, processedCandleCache, (data) => {
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        if (a === 0) continue;

        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const chroma = max - min;
        const brightness = r * 0.299 + g * 0.587 + b * 0.114;

        const greenBlueExcess = Math.max(g - r, b - r);
        const colorfulness = Math.max(greenBlueExcess, r - Math.max(g, b));

        if (chroma < 25) {
          if (brightness > 230) {
            const highlightAlpha = Math.max(0, Math.floor(((brightness - 240) / 15) * 200));
            data[i + 3] = Math.min(a, highlightAlpha);
          } else {
            data[i + 3] = 0;
          }
        } else if (chroma < 45 && colorfulness < 30) {
          const factor = Math.max(0, (chroma - 25) / 20);
          data[i + 3] = Math.min(a, Math.floor(factor * 255));
        }
      }
    });
  }, [src, prebuiltWebp]);

  if (prebuiltWebp) {
    return (
      <img
        src={prebuiltWebp}
        alt={alt}
        width={560}
        height={305}
        decoding="async"
        style={{
          width: "100%",
          height: "100%",
          objectFit: "contain",
          pointerEvents: "none",
        }}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={alt}
      style={{
        width: "100%",
        height: "100%",
        objectFit: "contain",
        pointerEvents: "none",
      }}
    />
  );
}

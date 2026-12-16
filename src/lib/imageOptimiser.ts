import type { OptimisedImageResult } from '../types/plateIntel';

const MAX_LONGEST_EDGE = 1600;
const JPEG_QUALITY = 0.82;

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image for client-side optimisation'));
    img.src = src;
  });
}

function estimateBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * Resizes and compresses images client-side to max 1600px longest edge at JPEG 0.82
 * before base64 upload so mobile uploads complete in <500ms.
 */
export async function optimiseImageFile(file: File | Blob, fileName = 'capture.jpg'): Promise<OptimisedImageResult> {
  const started = performance.now();
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await loadImageElement(objectUrl);
    const { naturalWidth, naturalHeight } = img;
    const longestEdge = Math.max(naturalWidth, naturalHeight);
    const scale = longestEdge > MAX_LONGEST_EDGE ? MAX_LONGEST_EDGE / longestEdge : 1;

    const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
    const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');

    return {
      base64,
      dataUrl,
      mimeType: 'image/jpeg',
      width: targetWidth,
      height: targetHeight,
      originalBytes: file.size,
      optimisedBytes: estimateBase64Bytes(base64),
      durationMs: Math.round(performance.now() - started),
      fileName,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function optimiseDataUrl(dataUrl: string, fileName = 'camera-capture.jpg'): Promise<OptimisedImageResult> {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  return optimiseImageFile(blob, fileName);
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

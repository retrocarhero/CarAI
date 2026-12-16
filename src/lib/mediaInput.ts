import { Capacitor } from '@capacitor/core';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type { OptimisedImageResult } from '../types/plateIntel';
import { optimiseDataUrl, optimiseImageFile } from './imageOptimiser';

export interface PlatformCapabilities {
  isNativeAndroid: boolean;
  isNativePlatform: boolean;
  platform: string;
  supportsClipboardPaste: boolean;
  supportsNativeCamera: boolean;
}

export function getPlatformCapabilities(): PlatformCapabilities {
  const platform = Capacitor.getPlatform();
  const isNativePlatform = Capacitor.isNativePlatform();
  return {
    isNativeAndroid: isNativePlatform && platform === 'android',
    isNativePlatform,
    platform,
    supportsClipboardPaste: typeof window !== 'undefined' && 'ClipboardEvent' in window,
    supportsNativeCamera: isNativePlatform,
  };
}

/**
 * Captures a single photo via native Capacitor Camera on Android/iOS, or opens
 * a camera-hinted file input on Desktop/Web.
 */
export async function captureSinglePhoto(): Promise<OptimisedImageResult | null> {
  if (Capacitor.isNativePlatform()) {
    const photo = await Camera.getPhoto({
      quality: 85,
      allowEditing: false,
      resultType: CameraResultType.DataUrl,
      source: CameraSource.Camera,
      correctOrientation: true,
    });
    if (!photo.dataUrl) return null;
    return optimiseDataUrl(photo.dataUrl, `camera-${Date.now()}.jpg`);
  }

  return pickSingleWebFile('image/*', 'environment');
}

/**
 * Picks one or more photos from the device gallery.
 * Uses @capacitor/camera pickImages on native mobile, or <input multiple> on desktop web.
 */
export async function pickGalleryImages(): Promise<OptimisedImageResult[]> {
  if (Capacitor.isNativePlatform()) {
    const picked = await Camera.pickImages({
      quality: 85,
      limit: 10,
      correctOrientation: true,
    });

    const results: OptimisedImageResult[] = [];
    for (let i = 0; i < picked.photos.length; i += 1) {
      const photo = picked.photos[i];
      if (!photo?.webPath) continue;
      const response = await fetch(photo.webPath);
      const blob = await response.blob();
      results.push(await optimiseImageFile(blob, `gallery-${i + 1}-${Date.now()}.jpg`));
    }
    return results;
  }

  const files = await pickMultipleWebFiles('image/*');
  return optimiseFileList(files);
}

/**
 * Extracts all image files from a DragEvent (supports both direct files and dropped folders).
 */
export async function extractImagesFromDropEvent(
  event: DragEvent,
): Promise<OptimisedImageResult[]> {
  const dt = event.dataTransfer;
  if (!dt) return [];

  const files: File[] = [];

  if (dt.items && dt.items.length > 0) {
    const entries: FileSystemEntry[] = [];
    for (let i = 0; i < dt.items.length; i += 1) {
      const item = dt.items[i];
      if (!item || item.kind !== 'file') continue;
      const entry = item.webkitGetAsEntry?.();
      if (entry) {
        entries.push(entry);
      } else {
        const file = item.getAsFile();
        if (file && file.type.startsWith('image/')) files.push(file);
      }
    }

    for (const entry of entries) {
      const nested = await collectImageFilesFromEntry(entry);
      files.push(...nested);
    }
  } else if (dt.files) {
    for (let i = 0; i < dt.files.length; i += 1) {
      const file = dt.files[i];
      if (file && file.type.startsWith('image/')) files.push(file);
    }
  }

  return optimiseFileList(files);
}

/**
 * Extracts image files from a Cmd+V / Ctrl+V ClipboardEvent.
 */
export async function extractImagesFromPasteEvent(
  event: ClipboardEvent,
): Promise<OptimisedImageResult[]> {
  const items = event.clipboardData?.items;
  if (!items) return [];

  const files: File[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item && item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }

  return optimiseFileList(files);
}

export async function optimiseFileList(files: File[] | FileList): Promise<OptimisedImageResult[]> {
  const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
  const settled = await Promise.all(
    imageFiles.map((file) => optimiseImageFile(file, file.name || `upload-${Date.now()}.jpg`)),
  );
  return settled;
}

/**
 * Exports a dossier (Markdown or JSON) using Capacitor Filesystem + Share on native Android,
 * or standard browser download on Desktop/Web.
 */
export async function exportTextDocument(options: {
  fileName: string;
  content: string;
  mimeType: string;
  title: string;
}): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const saved = await Filesystem.writeFile({
      path: options.fileName,
      data: options.content,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    await Share.share({
      title: options.title,
      url: saved.uri,
      dialogTitle: `Share ${options.title}`,
    });
    return;
  }

  const blob = new Blob([options.content], { type: options.mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = options.fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Exports a real binary PDF file via Capacitor Filesystem + Share on native Android,
 * or direct binary `.pdf` download on Desktop/Web (never opens a blank tab).
 */
export async function exportBinaryPdf(options: {
  fileName: string;
  base64Data: string;
  blob: Blob;
  title: string;
}): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const saved = await Filesystem.writeFile({
      path: options.fileName,
      data: options.base64Data,
      directory: Directory.Cache,
    });
    await Share.share({
      title: options.title,
      url: saved.uri,
      dialogTitle: `Share ${options.title}`,
    });
    return;
  }

  const url = URL.createObjectURL(options.blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = options.fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function collectImageFilesFromEntry(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    return new Promise((resolve) => {
      fileEntry.file(
        (file) => resolve(file.type.startsWith('image/') ? [file] : []),
        () => resolve([]),
      );
    });
  }

  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const reader = dirEntry.createReader();
    const collected: File[] = [];

    const readBatch = (): Promise<FileSystemEntry[]> =>
      new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));

    let batch = await readBatch();
    while (batch.length > 0) {
      for (const child of batch) {
        const nested = await collectImageFilesFromEntry(child);
        collected.push(...nested);
      }
      batch = await readBatch();
    }
    return collected;
  }

  return [];
}

function pickSingleWebFile(
  accept: string,
  capture?: 'environment' | 'user',
): Promise<OptimisedImageResult | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    if (capture) input.setAttribute('capture', capture);
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      try {
        resolve(await optimiseImageFile(file, file.name));
      } catch {
        resolve(null);
      }
    };
    input.click();
  });
}

function pickMultipleWebFiles(accept: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = true;
    input.onchange = () => {
      resolve(input.files ? Array.from(input.files) : []);
    };
    input.click();
  });
}

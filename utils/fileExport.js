// Cross-platform file saving for exports (CSV / XLSX).
// In the Android/iOS Capacitor WebView, <a download> with blob/data URIs and XLSX.writeFile do nothing
// (no DownloadListener), so on native we write to cache and open the share sheet (same pattern as the PDF exports).
import { Capacitor } from '@capacitor/core';

const blobToBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });

/** Saves a Blob as `filename`: browser download on web, cache file + share sheet in the native app. */
export async function saveBlob(blob, filename) {
  if (Capacitor.isNativePlatform()) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const saved = await Filesystem.writeFile({
      path: filename,
      data: await blobToBase64(blob),
      directory: Directory.Cache
    });
    await Share.share({ title: filename, url: saved.uri, dialogTitle: 'Save or Share Report' });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Saves CSV text (UTF-8 BOM added so Excel renders non-ASCII correctly). */
export const saveCsvText = (csv, filename) =>
  saveBlob(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), filename);

/** Saves an XLSX workbook (SheetJS) as `filename`. */
export async function saveWorkbook(XLSX, wb, filename) {
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return saveBlob(
    new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    filename
  );
}

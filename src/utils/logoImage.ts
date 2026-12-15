export async function compressLogoFileToDataUrl(file: File): Promise<string> {
  if (file.type === 'image/svg+xml') {
    const text = await file.text();
    const encoded = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(text)))}`;
    if (encoded.length <= 32000) return encoded;
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Unable to read logo image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image format selected.'));
      img.onload = () => {
        const maxDim = 220;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || 1) * scale));
        const h = Math.max(1, Math.round((img.height || 1) * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        const tryEncode = (mime: string, quality: number) => canvas.toDataURL(mime, quality);
        let result = tryEncode('image/png', 0.92);
        if (result.length > 30000) {
          result = tryEncode('image/webp', 0.85);
        }
        if (result.length > 30000) {
          result = tryEncode('image/jpeg', 0.78);
        }
        if (result.length > 32000) {
          canvas.width = Math.max(1, Math.round(w * 0.7));
          canvas.height = Math.max(1, Math.round(h * 0.7));
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          result = canvas.toDataURL('image/jpeg', 0.72);
        }
        resolve(result);
      };
      img.src = typeof reader.result === 'string' ? reader.result : '';
    };
    reader.readAsDataURL(file);
  });
}

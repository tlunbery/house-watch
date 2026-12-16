export function fitWithin(w: number, h: number, max: number): { w: number; h: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { w: Math.round(w * scale), h: Math.round(h * scale) };
}

/** Downscale a photo to JPEG on the phone before upload. Falls back to the original file. */
export async function shrinkImage(file: File, max = 1600, quality = 0.8): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const { w, h } = fitWithin(bmp.width, bmp.height, max);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", quality));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

export async function uploadPhoto(entryId: number, file: File): Promise<{ id: number; url: string }> {
  const blob = await shrinkImage(file);
  const fd = new FormData();
  const type = blob.type || file.type || "image/jpeg";
  fd.append("file", new File([blob], "photo." + (type.split("/")[1] || "jpg"), { type }));
  const res = await fetch(`/api/entries/${entryId}/photos`, { method: "POST", body: fd, credentials: "same-origin" });
  if (!res.ok) {
    const { ApiError } = await import("./api");
    throw new ApiError(res.status, await res.json().catch(() => null));
  }
  return res.json();
}

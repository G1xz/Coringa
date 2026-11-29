export const MAX_CAMERA_BYTES = 32 * 1024;
export const CAMERA_TTL = 5000;
export function validCameraFrame(image, screen = false) {
  const maxBytes = screen ? 96 * 1024 : MAX_CAMERA_BYTES;
  if (typeof image !== 'string' || image.length > Math.ceil(maxBytes / 3) * 4 + 23 || !image.startsWith('data:image/jpeg;base64,')) return false;
  const encoded = image.slice(23);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return false;
  const data = Buffer.from(encoded, 'base64');
  if (data.length > maxBytes || data.length < 12 || data.readUInt16BE(0) !== 0xffd8 || data.readUInt16BE(data.length - 2) !== 0xffd9) return false;
  for (let offset = 2; offset + 4 <= data.length;) {
    if (data[offset] !== 0xff) return false;
    const marker = data[offset + 1]; offset += 2;
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
    const length = data.readUInt16BE(offset);
    if (length < 2 || offset + length > data.length) return false;
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      if (length < 8) return false;
      const height = data.readUInt16BE(offset + 3), width = data.readUInt16BE(offset + 5);
      return width >= 16 && height >= 16 && width <= (screen ? 960 : 480) && height <= (screen ? 720 : 360);
    }
    offset += length;
  }
  return false;
}

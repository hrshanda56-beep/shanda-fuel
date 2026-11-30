/**
 * Turns a chosen picture of a stamp or a signature into the small JPEG on white that is stored and
 * printed. Only plain pixels are ever kept (the picture is drawn onto a canvas), so nothing in an
 * uploaded file can run or carry a link.
 */
import { loadPicture, render } from '../sales-documents/logo-image';

export {
  LOGO_ACCEPT as PICTURE_ACCEPT,
  isLogoFileType as isPictureFileType,
} from '../sales-documents/logo-image';

const SIGNATURE_BOX = { width: 450, height: 150 };
const STAMP_BOX = { width: 300, height: 300 };
const MAX_JPEG_BASE64 = 250000;

const base64Of = (url: string) => url.slice(url.indexOf(',') + 1);

/** Throws when the picture cannot be read or the result would be too large. */
export async function makePictureJpeg(file: File, kind: 'signature' | 'stamp'): Promise<string> {
  const picture = await loadPicture(file);
  const box = kind === 'stamp' ? STAMP_BOX : SIGNATURE_BOX;
  const jpeg = base64Of(render(picture, box, '#ffffff').toDataURL('image/jpeg', 0.9));
  if (jpeg.length > MAX_JPEG_BASE64) throw new Error('too large');
  return jpeg;
}

import { saveAs } from 'file-saver';

function isAppleTouch() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

function showForSaving(uri: string) {
  const page = document.createElement('div');
  page.setAttribute('role', 'dialog');
  page.setAttribute('aria-label', 'Save your picture');
  page.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#F7F3EC;display:flex;flex-direction:column;align-items:center;gap:14px;overflow:auto;padding:calc(env(safe-area-inset-top) + 16px) 20px calc(env(safe-area-inset-bottom) + 20px);font-family:-apple-system,sans-serif;color:#283421';
  const text = document.createElement('div');
  text.textContent = 'Press and hold the picture, then tap “Save to Photos”.';
  text.style.cssText = 'font-size:17px;font-weight:600;text-align:center';
  const image = document.createElement('img');
  image.src = uri;
  image.alt = 'You wearing the top';
  image.style.cssText = 'max-width:100%;max-height:70vh;border-radius:16px;-webkit-touch-callout:default';
  const close = document.createElement('button');
  close.textContent = 'Done';
  close.style.cssText = 'min-height:50px;width:100%;max-width:420px;border:0;border-radius:999px;background:#586648;color:#FFFCF6;font-size:16px;font-weight:700';
  close.onclick = () => { page.remove(); URL.revokeObjectURL(uri); };
  page.append(text, image, close);
  document.body.append(page);
}

export async function saveResult(dataUri: string): Promise<void> {
  const blob = await (await fetch(dataUri)).blob();
  if (isAppleTouch()) showForSaving(URL.createObjectURL(blob));
  else saveAs(blob, 'fitcheck-try-on.png');
}

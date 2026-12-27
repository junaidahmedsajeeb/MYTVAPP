/**
 * Cross-browser device detection & safe DOM helpers for Android phones,
 * desktop browsers, and legacy Smart TV browsers (Samsung Tizen, LG webOS,
 * Android TV WebView, Fire TV, Opera TV, Sony BRAVIA, NetCast, older Safari).
 */

export function isSmartTvBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = String(navigator.userAgent || '').toLowerCase();
  return /(smart[- ]?tv|smarttv|tizen|web0s|webos|netcast|bravia|hbbtv|opera tv|pov_tv|googletv|android tv|aft[a-z0-9]|firetv|crkey|viera|mibox|mitv|appletv|roku|philips.*tv|hisense|tcl.*tv|vidaa|dtv|large screen)/.test(
    ua
  );
}

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(String(navigator.userAgent || ''));
}

export function isLegacyBrowser(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const supportsAspectRatio =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('aspect-ratio', '16 / 9');
    return !supportsAspectRatio || typeof AbortController === 'undefined';
  } catch {
    return true;
  }
}

export function safeScrollToTop(smooth = true): void {
  if (typeof window === 'undefined') return;
  try {
    if (smooth) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.scrollTo(0, 0);
    }
  } catch {
    try {
      window.scrollTo(0, 0);
    } catch {
      // ignore
    }
  }
}

export function safeScrollByX(el: HTMLElement | null, deltaX: number): void {
  if (!el) return;
  try {
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: deltaX, behavior: 'smooth' });
      return;
    }
  } catch {
    // fallback below
  }
  try {
    el.scrollLeft += deltaX;
  } catch {
    // ignore
  }
}

export function safeScrollIntoView(
  el: HTMLElement | null,
  block: ScrollLogicalPosition = 'nearest'
): void {
  if (!el || typeof el.scrollIntoView !== 'function') return;
  try {
    el.scrollIntoView({ behavior: 'smooth', block, inline: 'nearest' });
  } catch {
    try {
      el.scrollIntoView(block === 'start');
    } catch {
      // ignore
    }
  }
}

export function safeFocus(el: HTMLElement | null): void {
  if (!el || typeof el.focus !== 'function') return;
  try {
    el.focus({ preventScroll: false });
  } catch {
    try {
      el.focus();
    } catch {
      // ignore
    }
  }
}

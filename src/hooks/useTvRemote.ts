import { useEffect, useRef, useState } from 'react';

interface TvRemoteOptions {
  enabled: boolean;
  onNextChannel: () => void;
  onPrevChannel: () => void;
  onJumpChannelNumber: (num: number) => void;
  onExitMax?: () => void;
}

/**
 * Provides Smart TV D-pad, media remote CH+/CH-, and numeric channel entry
 * across Android TV boxes, Fire TV, Samsung/LG TV browsers, and desktops.
 */
export function useTvRemote({
  enabled,
  onNextChannel,
  onPrevChannel,
  onJumpChannelNumber,
  onExitMax,
}: TvRemoteOptions) {
  const [digitsBuffer, setDigitsBuffer] = useState('');
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;

      // Dedicated TV remote channel buttons & PageUp/PageDown
      if (
        e.key === 'ChannelUp' ||
        e.key === 'MediaTrackNext' ||
        e.key === 'PageUp'
      ) {
        e.preventDefault();
        onNextChannel();
        return;
      }
      if (
        e.key === 'ChannelDown' ||
        e.key === 'MediaTrackPrevious' ||
        e.key === 'PageDown'
      ) {
        e.preventDefault();
        onPrevChannel();
        return;
      }

      // Escape / Back closes max player if open
      if ((e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack') && onExitMax) {
        onExitMax();
        return;
      }

      // Numeric quick channel switching (e.g. type "12" on TV remote)
      if (/^[0-9]$/.test(e.key)) {
        setDigitsBuffer((prev) => {
          const next = (prev + e.key).slice(0, 3);
          if (timerRef.current) window.clearTimeout(timerRef.current);
          timerRef.current = window.setTimeout(() => {
            const parsed = Number(next);
            if (parsed > 0) onJumpChannelNumber(parsed);
            setDigitsBuffer('');
          }, 1100);
          return next;
        });
        return;
      }

      if (!enabled) return;

      // In Smart TV Mode, move focus smoothly across focusable cards/buttons with Arrow keys
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        const focusables = Array.from(
          document.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], [tabindex="0"]'
          )
        ).filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && el.offsetParent !== null;
        });

        const current = document.activeElement as HTMLElement | null;
        const currentIdx = current ? focusables.indexOf(current) : -1;

        if (currentIdx === -1) {
          focusables[0]?.focus();
          return;
        }

        const cRect = current!.getBoundingClientRect();
        const cx = cRect.left + cRect.width / 2;
        const cy = cRect.top + cRect.height / 2;

        let bestEl: HTMLElement | null = null;
        let bestScore = Infinity;

        for (const candidate of focusables) {
          if (candidate === current) continue;
          const r = candidate.getBoundingClientRect();
          const tx = r.left + r.width / 2;
          const ty = r.top + r.height / 2;
          const dx = tx - cx;
          const dy = ty - cy;

          const valid =
            (e.key === 'ArrowRight' && dx > 12) ||
            (e.key === 'ArrowLeft' && dx < -12) ||
            (e.key === 'ArrowDown' && dy > 12) ||
            (e.key === 'ArrowUp' && dy < -12);

          if (!valid) continue;

          const primaryDist = e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? Math.abs(dx) : Math.abs(dy);
          const crossDist = e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? Math.abs(dy) : Math.abs(dx);
          const score = primaryDist + crossDist * 2.1;

          if (score < bestScore) {
            bestScore = score;
            bestEl = candidate;
          }
        }

        if (bestEl) {
          e.preventDefault();
          bestEl.focus({ preventScroll: false });
          bestEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [enabled, onNextChannel, onPrevChannel, onJumpChannelNumber, onExitMax]);

  return { digitsBuffer };
}

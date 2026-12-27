import { useEffect, useRef, useState } from 'react';
import { safeFocus, safeScrollIntoView } from '../utils/compat.ts';

interface TvRemoteOptions {
  enabled: boolean;
  onNextChannel: () => void;
  onPrevChannel: () => void;
  onJumpChannelNumber: (num: number) => void;
  onExitMax?: () => void;
}

/**
 * Provides Smart TV D-pad, media remote CH+/CH-, Back key, and numeric channel entry
 * across Android TV boxes, Fire TV, Samsung Tizen, LG webOS, Opera TV, and desktops.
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

  // Move focus to the first interactive card/button when entering TV Mode so the remote works immediately
  useEffect(() => {
    if (!enabled) return;
    const t = window.setTimeout(() => {
      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement) return;
      const first = document.querySelector<HTMLElement>(
        'main button:not([disabled]), header button:not([disabled])'
      );
      if (first) safeFocus(first);
    }, 120);
    return () => window.clearTimeout(t);
  }, [enabled]);

  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
    };

    const getDirection = (e: KeyboardEvent): 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | null => {
      if (e.key === 'ArrowUp' || e.key === 'Up' || e.keyCode === 38) return 'ArrowUp';
      if (e.key === 'ArrowDown' || e.key === 'Down' || e.keyCode === 40) return 'ArrowDown';
      if (e.key === 'ArrowLeft' || e.key === 'Left' || e.keyCode === 37) return 'ArrowLeft';
      if (e.key === 'ArrowRight' || e.key === 'Right' || e.keyCode === 39) return 'ArrowRight';
      return null;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;

      const kc = e.keyCode || 0;

      // Dedicated TV remote channel buttons & PageUp/PageDown (including LG/Samsung keyCodes 427/428)
      if (
        e.key === 'ChannelUp' ||
        e.key === 'MediaTrackNext' ||
        e.key === 'PageUp' ||
        kc === 427 ||
        kc === 33
      ) {
        e.preventDefault();
        onNextChannel();
        return;
      }
      if (
        e.key === 'ChannelDown' ||
        e.key === 'MediaTrackPrevious' ||
        e.key === 'PageDown' ||
        kc === 428 ||
        kc === 34
      ) {
        e.preventDefault();
        onPrevChannel();
        return;
      }

      // Escape / Back (461 = LG webOS Back, 10009 = Samsung Tizen Back, 27 = Escape)
      if (
        (e.key === 'Escape' ||
          e.key === 'GoBack' ||
          e.key === 'BrowserBack' ||
          kc === 27 ||
          kc === 461 ||
          kc === 10009) &&
        onExitMax
      ) {
        onExitMax();
        return;
      }

      // Numeric quick channel switching (e.g. type "12" on TV remote)
      if (/^[0-9]$/.test(e.key) || (kc >= 48 && kc <= 57)) {
        const digit = /^[0-9]$/.test(e.key) ? e.key : String(kc - 48);
        setDigitsBuffer((prev) => {
          const next = (prev + digit).slice(0, 3);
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

      const dir = getDirection(e);
      if (dir) {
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
          if (focusables[0]) safeFocus(focusables[0]);
          return;
        }

        const cRect = current!.getBoundingClientRect();
        const cx = cRect.left + cRect.width / 2;
        const cy = cRect.top + cRect.height / 2;

        let bestEl: HTMLElement | null = null;
        let bestScore = Infinity;

        for (let i = 0; i < focusables.length; i++) {
          const candidate = focusables[i];
          if (candidate === current) continue;
          const r = candidate.getBoundingClientRect();
          const tx = r.left + r.width / 2;
          const ty = r.top + r.height / 2;
          const dx = tx - cx;
          const dy = ty - cy;

          const valid =
            (dir === 'ArrowRight' && dx > 12) ||
            (dir === 'ArrowLeft' && dx < -12) ||
            (dir === 'ArrowDown' && dy > 12) ||
            (dir === 'ArrowUp' && dy < -12);

          if (!valid) continue;

          const primaryDist = dir === 'ArrowLeft' || dir === 'ArrowRight' ? Math.abs(dx) : Math.abs(dy);
          const crossDist = dir === 'ArrowLeft' || dir === 'ArrowRight' ? Math.abs(dy) : Math.abs(dx);
          const score = primaryDist + crossDist * 2.1;

          if (score < bestScore) {
            bestScore = score;
            bestEl = candidate;
          }
        }

        if (bestEl) {
          e.preventDefault();
          safeFocus(bestEl);
          safeScrollIntoView(bestEl, 'nearest');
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

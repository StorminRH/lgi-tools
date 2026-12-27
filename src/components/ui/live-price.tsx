'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from './cn';

export type LivePriceSnapshot = { value: string; pending: boolean };

export function livePriceTransition(
  previous: LivePriceSnapshot | null,
  next: LivePriceSnapshot,
): 'none' | 'confirm' {
  if (previous === null || next.pending) return 'none';
  return previous.pending || previous.value !== next.value ? 'confirm' : 'none';
}

export type ConfirmFlashHost = {
  classList: { add(token: string): void; remove(token: string): void };
  offsetWidth: number;
  addEventListener(type: 'animationend', listener: (event: AnimationEvent) => void): void;
  removeEventListener(type: 'animationend', listener: (event: AnimationEvent) => void): void;
};

export type ConfirmFlashScheduler = {
  requestAnimationFrame: (callback: FrameRequestCallback) => number;
  cancelAnimationFrame: (handle: number) => void;
  prefersReducedMotion: () => boolean;
};

function browserConfirmFlashScheduler(): ConfirmFlashScheduler {
  return {
    requestAnimationFrame: (callback) => window.requestAnimationFrame(callback),
    cancelAnimationFrame: (handle) => window.cancelAnimationFrame(handle),
    prefersReducedMotion: () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  };
}

export function scheduleConfirmFlash(
  el: ConfirmFlashHost,
  scheduler: ConfirmFlashScheduler,
): { cleanup: () => void; isArmed: () => boolean } {
  const onEnd = (event: AnimationEvent) => {
    if (event.target !== event.currentTarget) return;
    if (event.animationName !== 'price-flash') return;
    el.classList.remove('price-flash');
  };

  el.classList.remove('price-flash');
  let armed = false;
  let inner = 0;
  const outer = scheduler.requestAnimationFrame(() => {
    inner = scheduler.requestAnimationFrame(() => {
      armed = true;
      if (scheduler.prefersReducedMotion()) return;
      void el.offsetWidth;
      el.classList.add('price-flash');
      el.addEventListener('animationend', onEnd);
    });
  });

  return {
    isArmed: () => armed,
    cleanup: () => {
      scheduler.cancelAnimationFrame(outer);
      scheduler.cancelAnimationFrame(inner);
      el.removeEventListener('animationend', onEnd);
      el.classList.remove('price-flash');
    },
  };
}

/** Long enough for the wave to cross a typical price once. */
const FULL_WAVE_MS = 1_000;

/**
 * Whether the price should be waving. A refresh that finishes sooner than one
 * full wave keeps waving until that wave is done, so a quick one still shows.
 */
function useWaving(pending: boolean): boolean {
  const [waving, setWaving] = useState(pending);
  const endsAt = useRef<number | null>(null);
  if (pending && !waving) setWaving(true);

  useEffect(() => {
    if (pending) {
      endsAt.current = performance.now() + FULL_WAVE_MS;
      return;
    }
    if (endsAt.current === null) return;
    const timer = setTimeout(() => setWaving(false), Math.max(0, endsAt.current - performance.now()));
    return () => clearTimeout(timer);
  }, [pending]);

  return waving;
}

/** The price again as separate characters, drawn over the real one for live-price.css to move. */
function PriceWave({ value }: { value: string }) {
  return (
    <span aria-hidden="true" className="price-wave">
      {[...value].map((character, index) => <span key={index}>{character}</span>)}
    </span>
  );
}

/**
 * A price that waves while it refreshes and flashes once the refresh is done.
 * The new value shows as soon as it arrives, even if the wave is still finishing.
 * The price itself stays one text throughout, so it can be selected and copied.
 */
export function LivePrice({
  value,
  pending = false,
  className,
}: {
  value: string;
  pending?: boolean;
  className?: string;
}) {
  const waving = useWaving(pending);
  const ref = useRef<HTMLSpanElement>(null);
  const previous = useRef<LivePriceSnapshot | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const next = { value, pending: waving };
    const prior = previous.current;
    const transition = livePriceTransition(prior, next);

    if (waving || transition !== 'confirm') {
      previous.current = next;
      el.classList.remove('price-flash');
      return;
    }

    previous.current = next;
    const flash = scheduleConfirmFlash(el, browserConfirmFlashScheduler());
    return () => {
      flash.cleanup();
      if (!flash.isArmed()) previous.current = prior;
    };
  }, [waving, value]);

  return (
    <span
      ref={ref}
      data-price-state={pending ? 'pending' : 'settled'}
      aria-busy={pending || undefined}
      className={cn('price-live font-ui tabular-nums', waving && 'price-pending', className)}
    >
      <span className="price-text">{value}</span>
      {waving ? <PriceWave value={value} /> : null}
    </span>
  );
}

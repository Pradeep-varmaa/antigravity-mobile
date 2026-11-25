'use client';

import { useEffect } from 'react';

export function ViewportSync() {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const root = document.documentElement;
    let lastWidth = window.innerWidth;
    let maxHeight = window.visualViewport?.height ?? window.innerHeight;
    let settleTimer: number | undefined;

    const updateViewport = () => {
      const vv = window.visualViewport;
      const currentWidth = window.innerWidth;

      if (Math.abs(currentWidth - lastWidth) > 10) {
        lastWidth = currentWidth;
        maxHeight = vv?.height ?? window.innerHeight;
      }

      if (vv) {
        const height = Math.round(vv.height);
        const offsetTop = Math.max(0, Math.round(vv.offsetTop));

        if (height > maxHeight) {
          maxHeight = height;
        }

        root.style.setProperty('--app-height', `${height}px`);
        root.style.setProperty('--app-offset-top', `${offsetTop}px`);

        const isMobileWidth = currentWidth < 768;
        const heightDrop = Math.max(maxHeight - height, window.innerHeight - height);
        root.classList.toggle('keyboard-open', isMobileWidth && heightDrop > 120);

        if (window.scrollY !== 0 || window.scrollX !== 0) {
          window.scrollTo(0, 0);
        }
      } else {
        root.style.setProperty('--app-height', `${window.innerHeight}px`);
        root.style.setProperty('--app-offset-top', '0px');
        root.classList.remove('keyboard-open');
      }
    };

    const scheduleSettle = () => {
      updateViewport();
      if (settleTimer) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(updateViewport, 120);
    };

    updateViewport();

    const vv = window.visualViewport;
    vv?.addEventListener('resize', updateViewport);
    vv?.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);
    window.addEventListener('orientationchange', scheduleSettle);
    window.addEventListener('focusin', scheduleSettle);
    window.addEventListener('focusout', scheduleSettle);

    return () => {
      if (settleTimer) window.clearTimeout(settleTimer);
      vv?.removeEventListener('resize', updateViewport);
      vv?.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('orientationchange', scheduleSettle);
      window.removeEventListener('focusin', scheduleSettle);
      window.removeEventListener('focusout', scheduleSettle);
    };
  }, []);

  return null;
}

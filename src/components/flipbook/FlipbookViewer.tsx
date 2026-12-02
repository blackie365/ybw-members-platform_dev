'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Grid3X3,
  Megaphone,
  Maximize2,
  Minimize2,
  X,
  ZoomIn,
} from 'lucide-react';
import type { PageFlip } from 'page-flip';
import type { FlipbookManifest } from '@/features/flipbook/domain/types';
import { flipbookAspectRatio } from '@/features/flipbook/domain/types';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/Logo';

interface FlipbookViewerProps {
  manifest: FlipbookManifest;
}

interface BookLayout {
  pageWidth: number;
  pageHeight: number;
  spread: boolean;
}

function pageFromUrl(pageCount: number): number {
  if (typeof window === 'undefined') return 1;
  const raw = Number(new URLSearchParams(window.location.search).get('page'));
  if (!Number.isFinite(raw)) return 1;
  return Math.min(pageCount, Math.max(1, Math.round(raw)));
}

/**
 * Stop page-flip's pointer handlers on the book from seeing events aimed at a
 * link. `clickEventForward` already does this for <a>/<button>, but this keeps
 * the link usable if that setting changes and stops the click bubbling into
 * any future page-level handler.
 */
function keepLinkClickable(el: HTMLElement) {
  const swallow = (event: Event) => event.stopPropagation();
  el.addEventListener('mousedown', swallow);
  el.addEventListener('pointerdown', swallow);
  el.addEventListener('touchstart', swallow, { passive: true });
  el.addEventListener('click', swallow);
}

export default function FlipbookViewer({ manifest }: FlipbookViewerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const flipRef = useRef<PageFlip | null>(null);
  const hydrateRef = useRef<((page: number) => void) | null>(null);

  const [current, setCurrent] = useState(1);
  const [ready, setReady] = useState(false);
  const [thumbsOpen, setThumbsOpen] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [adSlotOpen, setAdSlotOpen] = useState(true);
  const [layout, setLayout] = useState<BookLayout | null>(null);

  const pageCount = manifest.pageCount || manifest.pages.length;
  const aspect = flipbookAspectRatio(manifest);
  const currentPage = manifest.pages[current - 1] ?? manifest.pages[0];

  // Measure the available stage and choose a spread or single-page layout that
  // fits both dimensions. PageFlip then stretches to the container we size.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const measure = () => {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      if (!width || !height) return;

      const canSpread = width / height >= 2 * aspect;
      const pageHeight = canSpread
        ? Math.min(height, width / (2 * aspect))
        : Math.min(height, width / aspect);
      const pageWidth = pageHeight * aspect;

      setLayout((prev) => {
        const next: BookLayout = {
          pageWidth: Math.round(pageWidth),
          pageHeight: Math.round(pageHeight),
          spread: canSpread,
        };
        if (
          prev &&
          Math.abs(prev.pageWidth - next.pageWidth) < 3 &&
          Math.abs(prev.pageHeight - next.pageHeight) < 3 &&
          prev.spread === next.spread
        ) {
          return prev;
        }
        return next;
      });
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [aspect]);

  // PageFlip mutates and eventually removes its host element, so the host is
  // created imperatively inside a React-owned wrapper. That keeps StrictMode
  // remounts and resize re-inits safe.
  useEffect(() => {
    if (!layout || !wrapRef.current) return;

    let cancelled = false;
    let instance: PageFlip | null = null;
    let host: HTMLDivElement | null = null;

    (async () => {
      const { PageFlip: PageFlipCtor } = await import('page-flip');
      const wrap = wrapRef.current;
      if (cancelled || !wrap) return;
      const hostEl = document.createElement('div');
      host = hostEl;
      hostEl.style.width = `${layout.spread ? layout.pageWidth * 2 : layout.pageWidth}px`;
      hostEl.style.height = `${layout.pageHeight}px`;
      wrap.appendChild(hostEl);

      const pageEls = manifest.pages.map((page, i) => {
        const pageEl = document.createElement('div');
        pageEl.className = 'flip-page';
        pageEl.style.position = 'relative';
        pageEl.style.background = '#fff';
        if (i === 0 || i === manifest.pages.length - 1) {
          pageEl.dataset.density = 'hard';
        }

        const img = document.createElement('img');
        // Images are attached lazily: PageFlip positions every page on top of
        // the viewport, so the browser would otherwise treat all of them as
        // "in view" and pull the whole issue (20 MB+) on first paint.
        img.dataset.src = page.image;
        img.alt = `${manifest.title} — page ${page.index}`;
        img.decoding = 'async';
        img.draggable = false;
        img.style.display = 'block';
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.objectFit = 'contain';
        img.style.userSelect = 'none';
        pageEl.appendChild(img);

        for (const hotspot of page.hotspots ?? []) {
          const link = document.createElement('a');
          link.href = hotspot.href;
          link.title = hotspot.label || hotspot.href;
          link.style.cssText = `position:absolute;left:${hotspot.x}%;top:${hotspot.y}%;width:${hotspot.width}%;height:${hotspot.height}%;z-index:5;display:block;`;
          // Keep the magazine open: every click-through (external or internal)
          // opens in a new tab. mailto:/tel: hand off to the OS instead.
          if (!/^(mailto:|tel:)/i.test(hotspot.href)) {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
          }
          keepLinkClickable(link);
          pageEl.appendChild(link);
        }

        // Full-page adverts get a visible, clickable badge so a reader knows the
        // page is interactive. Unsold space uses the house CTA instead.
        if (page.ad) {
          const badge = document.createElement('a');
          badge.href = page.ad.href;
          badge.title = page.ad.house ? 'Advertise in Yorkshire BusinessWoman' : `Visit ${page.ad.label}`;
          badge.textContent = page.ad.house ? 'Advertise with us' : `Ad · ${page.ad.label}`;
          // Bottom corners usually carry the advertiser's printed phone,
          // email and web address, so the badge sits at the top-right instead,
          // clear of the folio (which is ~3% from the top on some pages).
          badge.style.cssText = [
            'position:absolute',
            'right:3%',
            'top:7%',
            'z-index:6',
            'display:inline-flex',
            'align-items:center',
            'gap:4px',
            'max-width:70%',
            'padding:5px 10px',
            'border-radius:999px',
            'background:rgba(5,5,5,0.82)',
            'color:#fff',
            'font:600 10px/1.2 ui-sans-serif,system-ui,sans-serif',
            'letter-spacing:0.06em',
            'text-transform:uppercase',
            'text-decoration:none',
            'white-space:nowrap',
            'overflow:hidden',
            'text-overflow:ellipsis',
            'box-shadow:0 2px 10px rgba(0,0,0,0.35)',
            'backdrop-filter:blur(4px)',
          ].join(';');
          // Stop the badge click from also starting a page turn underneath it.
          keepLinkClickable(badge);
          if (!/^(mailto:|tel:)/i.test(page.ad.href)) {
            badge.target = '_blank';
            badge.rel = 'noopener noreferrer';
          }
          pageEl.appendChild(badge);
        }

        hostEl.appendChild(pageEl);
        return pageEl;
      });

      const initial = pageFromUrl(pageCount);

      // Fetch only the pages near the reader's position. PageFlip moves these
      // same elements into its own block, so `pageEls` stays authoritative.
      const loadWindow = (center: number) => {
        const from = Math.max(1, center - 2);
        const to = Math.min(pageCount, center + 4);
        for (let index = from; index <= to; index += 1) {
          const img = pageEls[index - 1]?.querySelector('img');
          if (img && !img.hasAttribute('src') && img.dataset.src) {
            img.setAttribute('src', img.dataset.src);
          }
        }
      };
      hydrateRef.current = loadWindow;
      loadWindow(initial);

      instance = new PageFlipCtor(hostEl, {
        width: layout.pageWidth,
        height: layout.pageHeight,
        minWidth: layout.pageWidth,
        size: 'stretch',
        showCover: true,
        usePortrait: true,
        mobileScrollSupport: true,
        maxShadowOpacity: 0.45,
        flippingTime: 750,
        drawShadow: true,
        // page-flip treats a diagonal/5 square at each outer corner as the
        // page-turn zone (~560px on a magazine page). With the hover preview
        // on, reaching for a printed link or the ad badge near an edge folded
        // the corner over the link and moved it out from under the cursor.
        // Turning still works by clicking the page or dragging a corner.
        showPageCorners: false,
        // Let clicks on <a>/<button> inside a page through to the element
        // instead of starting a page turn. Without this, tapping an ad link
        // opened the advertiser and flipped the magazine at the same time.
        clickEventForward: true,
        startPage: initial - 1,
      });
      instance.loadFromHTML(pageEls);
      instance.on('flip', (event) => {
        const next = event.data + 1;
        setCurrent(next);
        const url = new URL(window.location.href);
        url.searchParams.set('page', String(next));
        window.history.replaceState({}, '', url);
      });

      flipRef.current = instance;
      setCurrent(initial);
      setReady(true);
    })();

    return () => {
      cancelled = true;
      try {
        instance?.destroy();
      } catch {
        // destroy() throws if the book never finished loading.
      }
      if (host?.isConnected) host.remove();
      flipRef.current = null;
      hydrateRef.current = null;
    };
  }, [layout, manifest, pageCount]);

  // Pull the pages around the reader's position into the browser cache so a
  // turn never lands on a blank sheet.
  useEffect(() => {
    hydrateRef.current?.(current);
  }, [current, manifest, pageCount]);

  const goTo = useCallback(
    (page: number) => {
      const target = Math.min(pageCount, Math.max(1, page));
      flipRef.current?.turnToPage(target - 1);
      setCurrent(target);
      const url = new URL(window.location.href);
      url.searchParams.set('page', String(target));
      window.history.replaceState({}, '', url);
    },
    [pageCount],
  );

  const prev = useCallback(() => flipRef.current?.flipPrev(), []);
  const next = useCallback(() => flipRef.current?.flipNext(), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setZoomOpen(false);
        setThumbsOpen(false);
        return;
      }
      if (zoomOpen || thumbsOpen) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        prev();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        next();
      } else if (event.key === 'Home') {
        event.preventDefault();
        goTo(1);
      } else if (event.key === 'End') {
        event.preventDefault();
        goTo(pageCount);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goTo, next, pageCount, prev, thumbsOpen, zoomOpen]);

  // The viewer is a fixed overlay; lock the page behind it so the site footer
  // never produces a scrollbar around the book.
  useEffect(() => {
    const html = document.documentElement;
    const previousHtml = html.style.overflow;
    const previousBody = document.body.style.overflow;
    html.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    return () => {
      html.style.overflow = previousHtml;
      document.body.style.overflow = previousBody;
    };
  }, []);

  useEffect(() => {
    const onChange = () => {
      const anyDoc = document as any;
      setIsFullscreen(Boolean(document.fullscreenElement || anyDoc.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange as any);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange as any);
    };
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      const anyDoc = document as any;
      if (!(document.fullscreenElement || anyDoc.webkitFullscreenElement)) {
        const el = rootRef.current as any;
        const request = el?.requestFullscreen ?? el?.webkitRequestFullscreen;
        if (!request) return;
        await request.call(el);
      } else {
        const exit = (document.exitFullscreen ?? anyDoc.webkitExitFullscreen) as
          | (() => Promise<void>)
          | undefined;
        await exit?.call(document);
      }
    } catch {
      // Fullscreen is best-effort (iOS Safari refuses it on some elements).
    }
  }, []);

  // A closed magazine shows the cover alone on the right-hand half of the
  // spread. Shift the whole book left so the cover appears centred, and mirror
  // the effect for the back cover at the end.
  const coverOffset =
    layout?.spread && current === 1
      ? -layout.pageWidth / 2
      : layout?.spread && current === pageCount
        ? layout.pageWidth / 2
        : 0;

  return (
    <div ref={rootRef} className="fixed inset-0 z-[100] flex flex-col bg-[#050505]">
      <header className="z-50 flex h-16 shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900/70 px-3 backdrop-blur-md sm:px-6">
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          <Link
            href="/magazine/flip"
            className="inline-flex items-center gap-2 text-sm uppercase tracking-[0.18em] text-zinc-400 transition-colors hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">All Editions</span>
          </Link>
          <div className="mx-1 hidden h-6 w-px bg-zinc-800 sm:block" />
          <div className="hidden items-center gap-3 sm:flex">
            <Logo className="h-8 brightness-0 invert" />
            <span className="text-zinc-500">|</span>
            <p className="max-w-[36ch] truncate text-sm font-medium uppercase tracking-wide text-accent">
              {manifest.issueLabel || manifest.title}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          <button
            type="button"
            onClick={() => setThumbsOpen((open) => !open)}
            className="flex h-9 w-9 items-center justify-center rounded-md text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
            title="Page thumbnails"
            aria-label="Page thumbnails"
          >
            <Grid3X3 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoomOpen(true)}
            className="flex h-9 w-9 items-center justify-center rounded-md text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="flex h-9 w-9 items-center justify-center rounded-md text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
            title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          {manifest.pdf ? (
            <Button
              variant="outline"
              size="sm"
              asChild
              className="ml-1 hidden border-zinc-700 text-zinc-300 hover:bg-zinc-800 sm:inline-flex"
            >
              {/* Downloads in place; target=_blank stops Safari from replacing
                  the magazine with the PDF viewer. */}
              <a href={manifest.pdf} download target="_blank" rel="noopener noreferrer">
                <Download className="mr-2 h-4 w-4" />
                PDF
              </a>
            </Button>
          ) : null}
        </div>
      </header>

      <main className="relative flex-1 overflow-hidden bg-black">
        <div className="absolute inset-x-0 top-0 bottom-16 flex items-center justify-center overflow-hidden px-2 sm:px-4">
          <div ref={stageRef} className="h-full w-full">
            <div
              ref={wrapRef}
              className="flex h-full w-full items-center justify-center transition-transform duration-300 ease-out"
              style={{ transform: `translateX(${coverOffset}px)` }}
            />
          </div>
        </div>

        {!ready ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="flex flex-col items-center gap-3 text-zinc-500">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-zinc-700 border-t-accent" />
              <p className="text-xs uppercase tracking-[0.2em]">Loading edition</p>
            </div>
          </div>
        ) : null}

        {manifest.adSlot && adSlotOpen ? (
          <div className="pointer-events-none absolute bottom-16 left-3 z-30 hidden sm:block">
            <div className="pointer-events-auto flex max-w-xs items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900/85 py-1 pl-3 pr-1 shadow-xl backdrop-blur">
              <Megaphone className="h-3.5 w-3.5 shrink-0 text-accent" />
              <a
                href={manifest.adSlot.href}
                className="truncate text-[11px] uppercase tracking-[0.12em] text-zinc-300 transition-colors hover:text-white"
                title={manifest.adSlot.label}
                {...(!/^(mailto:|tel:)/i.test(manifest.adSlot.href)
                  ? { target: '_blank', rel: 'noopener noreferrer' }
                  : {})}
              >
                {manifest.adSlot.text || manifest.adSlot.label}
              </a>
              <button
                type="button"
                onClick={() => setAdSlotOpen(false)}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-800 hover:text-white"
                aria-label="Dismiss advert"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
        ) : null}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex items-center justify-center pb-3 sm:pb-5">
          <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-zinc-800 bg-zinc-900/85 px-2 py-1.5 shadow-xl backdrop-blur">
            <button
              type="button"
              onClick={prev}
              disabled={current <= 1}
              className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white disabled:opacity-30"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <span className="min-w-[74px] text-center text-xs tabular-nums text-zinc-400">
              <span className="text-white">{current}</span> / {pageCount}
            </span>
            <button
              type="button"
              onClick={next}
              disabled={current >= pageCount}
              className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white disabled:opacity-30"
              aria-label="Next page"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
        </div>
      </main>

      {thumbsOpen ? (
        <div className="absolute inset-0 z-[60] flex justify-end bg-black/60" onClick={() => setThumbsOpen(false)}>
          <aside
            className="h-full w-full max-w-sm overflow-y-auto border-l border-zinc-800 bg-zinc-950 p-4"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <p className="text-sm uppercase tracking-[0.18em] text-zinc-400">Pages</p>
              <button
                type="button"
                onClick={() => setThumbsOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-white"
                aria-label="Close thumbnails"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {manifest.pages.map((page) => (
                <button
                  key={page.index}
                  type="button"
                  onClick={() => {
                    goTo(page.index);
                    setThumbsOpen(false);
                  }}
                  className={`group relative overflow-hidden rounded border transition-colors ${
                    page.index === current ? 'border-accent' : 'border-zinc-800 hover:border-zinc-600'
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={page.thumb ?? page.image}
                    alt={`Page ${page.index}`}
                    loading="lazy"
                    className="aspect-[3/4] w-full object-cover"
                  />
                  <span className="absolute bottom-0 right-0 bg-black/70 px-1.5 py-0.5 text-[10px] text-zinc-300">
                    {page.index}
                  </span>
                </button>
              ))}
            </div>
          </aside>
        </div>
      ) : null}

      {zoomOpen && currentPage ? (
        <div className="absolute inset-0 z-[70] overflow-auto bg-[#050505]" onClick={() => setZoomOpen(false)}>
          <div className="sticky top-0 z-10 flex items-center justify-between border-b border-zinc-800 bg-[#050505] px-4 py-3">
            <p className="text-sm text-zinc-400">
              Page {current} of {pageCount}
            </p>
            <button
              type="button"
              onClick={() => setZoomOpen(false)}
              className="flex h-9 w-9 items-center justify-center rounded-md text-zinc-300 hover:bg-zinc-800 hover:text-white"
              aria-label="Close zoom"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="flex min-h-full items-start justify-center p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={currentPage.image}
              alt={`${manifest.title} page ${current}`}
              width={currentPage.width}
              height={currentPage.height}
              className="h-auto w-full max-w-5xl bg-white"
              onClick={(event) => event.stopPropagation()}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

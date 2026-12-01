import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, BookOpen, Megaphone } from 'lucide-react';
import { listFlipbooks } from '@/features/flipbook/server/manifest';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  // The root layout appends the brand; keep the tab title from doubling up.
  title: { absolute: 'Digital Editions | Yorkshire BusinessWoman' },
  description: 'Read every Yorkshire BusinessWoman edition as a page-turning flipbook.',
  alternates: { canonical: '/magazine/flip' },
  robots: { index: false, follow: false },
};

export default async function FlipbookIndexPage() {
  const flipbooks = await listFlipbooks();
  const adSlot = flipbooks.find((flipbook) => flipbook.adSlot)?.adSlot ?? null;

  return (
    <div className="min-h-screen bg-[#050505] text-white">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <p className="mb-3 text-xs uppercase tracking-[0.28em] text-accent">Digital Editions</p>
        <h1 className="mb-3 font-serif text-4xl sm:text-5xl">Read the magazine</h1>
        <p className="mb-10 max-w-2xl text-zinc-400">
          Every page, exactly as it was designed in print — with page turning, zoom and a
          downloadable PDF.
        </p>

        {adSlot ? (
          <a
            href={adSlot.href}
            className="mb-10 flex items-center gap-4 rounded-lg border border-zinc-800 bg-gradient-to-r from-zinc-900/80 to-zinc-900/20 px-5 py-4 transition-colors hover:border-zinc-600"
            {...(!/^(mailto:|tel:)/i.test(adSlot.href)
              ? { target: '_blank', rel: 'noopener noreferrer' }
              : {})}
          >
            <Megaphone className="h-5 w-5 shrink-0 text-accent" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] uppercase tracking-[0.22em] text-zinc-500">Advertising</p>
              <p className="truncate text-sm text-zinc-200">
                {adSlot.text || adSlot.label}
              </p>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-zinc-500" />
          </a>
        ) : null}

        {flipbooks.length === 0 ? (
          <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-10 text-center text-zinc-400">
            <BookOpen className="mx-auto mb-3 h-8 w-8 text-zinc-600" />
            <p>No digital editions have been published yet.</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4">
            {flipbooks.map((flipbook) => (
              <Link
                key={flipbook.slug}
                href={`/magazine/flip/${flipbook.slug}`}
                className="group overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40 transition-colors hover:border-zinc-600"
              >
                <div className="relative aspect-[3/4] overflow-hidden bg-zinc-900">
                  {flipbook.coverImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={flipbook.coverImage}
                      alt={flipbook.title}
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                    />
                  ) : null}
                </div>
                <div className="flex items-center justify-between gap-2 p-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {flipbook.issueLabel || flipbook.title}
                    </p>
                    <p className="text-xs text-zinc-500">{flipbook.pageCount} pages</p>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-white" />
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

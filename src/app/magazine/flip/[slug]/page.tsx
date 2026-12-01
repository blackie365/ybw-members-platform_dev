import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import FlipbookViewer from '@/components/flipbook/FlipbookViewer';
import { getFlipbookManifest } from '@/features/flipbook/server/manifest';

export const dynamic = 'force-dynamic';
export const dynamicParams = true;

interface FlipbookPageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: FlipbookPageProps): Promise<Metadata> {
  const { slug } = await params;
  const manifest = await getFlipbookManifest(slug);

  if (!manifest) {
    return { title: 'Digital Edition | Yorkshire BusinessWoman' };
  }

  const title = manifest.issueLabel
    ? `${manifest.title} — ${manifest.issueLabel}`
    : manifest.title;
  // The root layout appends "| Yorkshire BusinessWoman"; use an absolute title
  // when the manifest already names the brand so the tab is not doubled up.
  const branded = /yorkshire businesswoman/i.test(title);

  return {
    robots: { index: false, follow: false },
    title: branded ? { absolute: title } : title,
    description:
      manifest.subtitle ||
      `Read ${manifest.title} as a page-turning digital edition of Yorkshire BusinessWoman.`,
    alternates: { canonical: `/magazine/flip/${manifest.slug}` },
    openGraph: {
      title,
      description:
        manifest.subtitle ||
        `Read ${manifest.title} as a page-turning digital edition of Yorkshire BusinessWoman.`,
      type: 'website',
      images: manifest.pages[0]?.image ? [{ url: manifest.pages[0].image }] : undefined,
    },
  };
}

export default async function FlipbookPage({ params }: FlipbookPageProps) {
  const { slug } = await params;
  const manifest = await getFlipbookManifest(slug);

  if (!manifest) notFound();

  return <FlipbookViewer manifest={manifest} />;
}

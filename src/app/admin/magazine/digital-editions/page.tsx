"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw,
  Trash2,
  UploadCloud,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { slugifyFlipbook } from "@/features/flipbook/domain/slug";

interface EditionSummary {
  slug: string;
  title: string;
  subtitle?: string;
  issueLabel?: string;
  publishDate?: string;
  coverImage?: string;
  pageCount: number;
}

type JobStatus = "queued" | "running" | "done" | "failed";

interface FlipbookJob {
  id: string;
  issueId?: string;
  slug: string;
  label: string;
  subtitle?: string;
  publishDate: string;
  status: JobStatus;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  pageCount?: number;
  log?: string;
}

interface MagazineIssueSummary {
  id: string;
  title: string;
  publishDate?: string;
  isLatest: boolean;
  expectedSlug: string;
}

interface FlipbookState {
  editions: EditionSummary[];
  jobs: FlipbookJob[];
  converter: { ok: boolean; error?: string };
  activeJobId: string | null;
  issues: MagazineIssueSummary[];
  liveIssueId: string | null;
}

function suggestSlug(label: string): string {
  const base = slugifyFlipbook(label);
  return base ? `ybw-${base}` : "";
}

function formatMonth(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}

function monthKey(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getUTCFullYear()}-${date.getUTCMonth()}`;
}

function StatusBadge({ status }: { status: JobStatus }) {
  if (status === "done") {
    return (
      <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200" variant="outline">
        <CheckCircle2 className="mr-1 h-3 w-3" />
        Ready
      </Badge>
    );
  }
  if (status === "failed") {
    return (
      <Badge className="bg-red-50 text-red-700 border-red-200" variant="outline">
        <XCircle className="mr-1 h-3 w-3" />
        Failed
      </Badge>
    );
  }
  return (
    <Badge className="bg-amber-50 text-amber-700 border-amber-200" variant="outline">
      <Loader2 className="mr-1 h-3 w-3 animate-spin" />
      {status === "queued" ? "Queued" : "Converting"}
    </Badge>
  );
}

export default function DigitalEditionsAdminPage() {
  const [state, setState] = useState<FlipbookState>({
    editions: [],
    jobs: [],
    converter: { ok: true },
    activeJobId: null,
    issues: [],
    liveIssueId: null,
  });
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [publishDate, setPublishDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [subtitle, setSubtitle] = useState("");
  const [ads, setAds] = useState("");
  const [issueId, setIssueId] = useState("");
  const [watchId, setWatchId] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<FlipbookJob | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/flipbooks", { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || "Could not load digital editions");
        return;
      }
      setState({
        editions: json.editions ?? [],
        jobs: json.jobs ?? [],
        converter: json.converter ?? { ok: false },
        activeJobId: json.activeJobId ?? null,
        issues: json.issues ?? [],
        liveIssueId: json.liveIssueId ?? null,
      });
      if (json.activeJobId) {
        setWatchId((current) => current ?? json.activeJobId);
      }
    } catch {
      toast.error("Could not load digital editions");
    }
  }, []);

  useEffect(() => {
    refresh().finally(() => setLoading(false));
  }, [refresh]);

  useEffect(() => {
    if (!watchId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      try {
        const res = await fetch(`/api/admin/flipbooks/${watchId}`, { cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          toast.error(json.error || "Lost track of the conversion");
          setWatchId(null);
          return;
        }

        const job = json.job as FlipbookJob;
        setActiveJob(job);
        setState((current) => ({
          ...current,
          jobs: [job, ...current.jobs.filter((item) => item.id !== job.id)],
        }));

        if (job.status === "done") {
          toast.success(`“${job.label}” is ready.`);
          setWatchId(null);
          refresh();
          return;
        }
        if (job.status === "failed") {
          toast.error(job.error || "Conversion failed.");
          setWatchId(null);
          refresh();
          return;
        }
      } catch {
        // Transient network blip: keep polling.
      }
      if (!cancelled) timer = setTimeout(tick, 3000);
    };

    tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [watchId, refresh]);

  useEffect(() => {
    if (issueId && state.issues.some((issue) => issue.id === issueId)) return;
    const fallbackId = state.liveIssueId ?? state.issues[0]?.id ?? "";
    if (fallbackId) setIssueId(fallbackId);
  }, [issueId, state.issues, state.liveIssueId]);

  const selectedIssue =
    state.issues.find((issue) => issue.id === issueId) ??
    null;
  const matchesSelectedIssueBySlug =
    Boolean(selectedIssue?.expectedSlug) &&
    selectedIssue?.expectedSlug === slug.trim();
  const matchesSelectedIssueByMonth =
    Boolean(selectedIssue?.publishDate) &&
    monthKey(selectedIssue?.publishDate) === monthKey(publishDate);
  const matchesSelectedIssue = matchesSelectedIssueBySlug || matchesSelectedIssueByMonth;
  const readyToPublish =
    Boolean(file) &&
    Boolean(label.trim()) &&
    Boolean(slug.trim()) &&
    Boolean(issueId) &&
    matchesSelectedIssue;

  useEffect(() => {
    if (!selectedIssue?.publishDate) return;
    const nextDate = String(selectedIssue.publishDate).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      setPublishDate(nextDate);
    }
  }, [selectedIssue?.id, selectedIssue?.publishDate]);

  const handleLabelChange = (value: string) => {
    setLabel(value);
    if (!slugEdited) setSlug(suggestSlug(value));
  };

  const handleSlugChange = (value: string) => {
    setSlugEdited(true);
    setSlug(slugifyFlipbook(value));
  };

  const handleUpload = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file) {
      toast.error("Choose the PDF first.");
      return;
    }
    if (!label.trim()) {
      toast.error("Add an issue label.");
      return;
    }
    if (!slug.trim()) {
      toast.error("Add a slug.");
      return;
    }
    if (!issueId) {
      toast.error("Choose which issue this PDF belongs to.");
      return;
    }
    if (!matchesSelectedIssue) {
      toast.error("Use the same month or matching slug as the issue you selected.");
      return;
    }
    if (file.size > 250 * 1024 * 1024) {
      toast.error("The PDF is larger than the 250 MB limit.");
      return;
    }

    setUploading(true);
    try {
      const form = new FormData();
      form.append("pdf", file);
      form.append("label", label.trim());
      form.append("slug", slug.trim());
      form.append("publishDate", publishDate);
      form.append("issueId", issueId);
      if (subtitle.trim()) form.append("subtitle", subtitle.trim());
      if (ads.trim()) form.append("ads", ads.trim());

      const res = await fetch("/api/admin/flipbooks", { method: "POST", body: form });
      const json = await res.json().catch(() => ({}));

      if (!res.ok) {
        toast.error(json.error || `Upload failed (${res.status})`);
        if (json.activeJobId) setWatchId(json.activeJobId);
        return;
      }

      toast.success("PDF uploaded — converting now.");
      setActiveJob(json.job as FlipbookJob);
      setWatchId(json.job.id);
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (edition: EditionSummary) => {
    const name = edition.issueLabel || edition.title;
    if (
      !confirm(
        `Delete the digital edition “${name}”? The page images and PDFs are removed from the server. This cannot be undone.`,
      )
    ) {
      return;
    }

    const res = await fetch(
      `/api/admin/flipbooks/editions/${encodeURIComponent(edition.slug)}`,
      { method: "DELETE" },
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(json.error || "Delete failed");
      return;
    }
    toast.success("Digital edition deleted");
    refresh();
  };

  const busy = Boolean(watchId || state.activeJobId);
  const recentFailure =
    !activeJob &&
    state.jobs[0]?.status === "failed" &&
    state.jobs[0].finishedAt &&
    Date.now() - Date.parse(state.jobs[0].finishedAt) < 24 * 60 * 60 * 1000
      ? state.jobs[0]
      : null;

  return (
    <div className="mx-auto max-w-7xl space-y-10 p-8">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <h1 className="text-3xl font-serif font-bold">Digital Editions</h1>
          <p className="mt-1 text-muted-foreground">
            Pick the issue first, then upload the print PDF. When the conversion
            finishes, that issue can take over <code>/new-edition</code> automatically.
          </p>
        </div>
        <Button variant="outline" onClick={refresh} className="h-11 gap-2" disabled={loading}>
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {!state.converter.ok ? (
        <Card className="flex items-start gap-3 border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-semibold">PDF tools are missing on the server</p>
            <p>{state.converter.error}</p>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-[1.05fr_0.95fr]">
        <Card className="p-6">
          <div className="mb-5 flex items-center gap-2">
            <UploadCloud className="h-5 w-5 text-accent" />
            <h2 className="text-lg font-semibold">Publish a new edition</h2>
          </div>

          <form onSubmit={handleUpload} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="edition-issue">Issue to publish</Label>
              <Select value={issueId} onValueChange={setIssueId}>
                <SelectTrigger id="edition-issue" className="h-12">
                  <SelectValue placeholder="Choose the issue this PDF belongs to" />
                </SelectTrigger>
                <SelectContent>
                  {state.issues.map((issue) => (
                    <SelectItem key={issue.id} value={issue.id}>
                      {issue.title}{issue.isLatest ? " (currently live)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                The converter will promote this issue after a successful upload, so
                you do not have to set it live separately.
              </p>
            </div>

            {selectedIssue ? (
              <div className="rounded-lg border bg-muted/30 p-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{selectedIssue.title}</span>
                  {selectedIssue.isLatest ? (
                    <Badge variant="outline" className="border-accent/30 text-accent">
                      Currently live
                    </Badge>
                  ) : (
                    <Badge variant="outline">Will become live after conversion</Badge>
                  )}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Expected month: <strong>{formatMonth(selectedIssue.publishDate)}</strong>
                  {" · "}
                  Expected issue slug: <code>{selectedIssue.expectedSlug || "—"}</code>
                </p>
                <p className="mt-2 text-xs">
                  {matchesSelectedIssue ? (
                    <span className="text-emerald-700">
                      This upload lines up with the selected issue by{" "}
                      {matchesSelectedIssueBySlug ? "slug" : "month"}.
                    </span>
                  ) : (
                    <span className="text-amber-700">
                      Update the upload month or slug so it matches this issue.
                    </span>
                  )}
                </p>
              </div>
            ) : null}

            <div className="space-y-2">
              <Label htmlFor="edition-pdf">Magazine PDF</Label>
              <Input
                id="edition-pdf"
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                className="h-12 cursor-pointer"
              />
              <p className="text-xs text-muted-foreground">
                Print master or a screen-exported PDF, up to 250 MB. The original is archived on
                the server as the print copy.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="edition-label">Issue label</Label>
                <Input
                  id="edition-label"
                  value={label}
                  onChange={(event) => handleLabelChange(event.target.value)}
                  placeholder="December 2026–January 2027"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="edition-slug">Slug</Label>
                <Input
                  id="edition-slug"
                  value={slug}
                  onChange={(event) => handleSlugChange(event.target.value)}
                  placeholder="ybw-december-2026-january-2027"
                  required
                />
                <p className="text-xs text-muted-foreground">
                  Used in the viewer URL. This must match the selected issue by slug or by month.
                </p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="edition-date">Publish date</Label>
                <Input
                  id="edition-date"
                  type="date"
                  value={publishDate}
                  onChange={(event) => setPublishDate(event.target.value)}
                  required
                />
                <p className="text-xs text-muted-foreground">
                  Keep this in the same month as the selected issue.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="edition-subtitle">Cover line (optional)</Label>
                <Input
                  id="edition-subtitle"
                  value={subtitle}
                  onChange={(event) => setSubtitle(event.target.value)}
                  placeholder="The power of saying no"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="edition-ads">Ad page links (optional)</Label>
              <Textarea
                id="edition-ads"
                value={ads}
                onChange={(event) => setAds(event.target.value)}
                rows={4}
                className="font-mono text-xs"
                placeholder={"14 = https://advertiser.co.uk | Advertiser name\n33 = /advertise\n39"}
              />
              <p className="text-xs text-muted-foreground">
                One advert per line: page number, link, then an optional advertiser name after{" "}
                <code>|</code>. Leave the link off (just the page number) for unsold space, and it
                shows the generic Advertise CTA. Pages left out get no advert badge.
              </p>
            </div>

            <Button
              type="submit"
              disabled={uploading || busy || !state.converter.ok || !readyToPublish}
              className="h-12 w-full gap-2 bg-accent text-white hover:bg-accent/90"
            >
              {uploading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Uploading PDF…
                </>
              ) : (
                <>
                  <UploadCloud className="h-4 w-4" />
                  Upload and publish
                </>
              )}
            </Button>

            <p className="text-xs text-muted-foreground">
              Rendering takes roughly 3–6 minutes. You can leave this page — the conversion
              continues on the server, and the selected issue is promoted when the flipbook finishes.
            </p>
          </form>
        </Card>

        <div className="space-y-6">
          {recentFailure ? (
            <Card className="border-red-200 bg-red-50 p-5 text-sm text-red-800">
              <div className="flex items-start gap-2">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">The last conversion didn’t finish</p>
                  <p className="mt-1 break-words">
                    {recentFailure.error || "The server stopped before it finished."}
                  </p>
                  <p className="mt-2 text-xs text-red-700/80">Upload the PDF again to retry.</p>
                </div>
              </div>
            </Card>
          ) : null}

          {activeJob ? (
            <Card className="p-6">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
                    {activeJob.status === "done"
                      ? "Published"
                      : activeJob.status === "failed"
                        ? "Conversion"
                        : "Converting"}
                  </p>
                  <h2 className="truncate text-lg font-semibold">{activeJob.label}</h2>
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    /magazine/flip/{activeJob.slug}
                  </p>
                </div>
                <StatusBadge status={activeJob.status} />
              </div>

              {activeJob.status === "done" ? (
                <>
                  <div className="mt-5 flex flex-wrap items-center gap-3">
                    <Button asChild className="gap-2 bg-black text-white hover:bg-zinc-800">
                      <a
                        href={`/magazine/flip/${activeJob.slug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="h-4 w-4" />
                        Open the edition
                      </a>
                    </Button>
                    <Button variant="outline" asChild>
                      <Link href="/new-edition" target="_blank" rel="noopener noreferrer">
                        Check /new-edition
                      </Link>
                    </Button>
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground">
                    If <code>/new-edition</code> still shows the previous issue,
                    set the matching issue live in the editor or use the same
                    publish month / slug here.
                  </p>
                </>
              ) : null}

              {activeJob.error ? (
                <p className="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-700">
                  {activeJob.error}
                </p>
              ) : null}

              {activeJob.log ? (
                <details className="mt-5">
                  <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
                    Conversion log
                  </summary>
                  <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-zinc-950 p-3 text-[11px] leading-relaxed text-zinc-300">
                    {activeJob.log}
                  </pre>
                </details>
              ) : null}
            </Card>
          ) : (
            <Card className="p-6">
              <h2 className="text-lg font-semibold">How this works</h2>
              <ol className="mt-4 space-y-3 text-sm text-muted-foreground">
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent/10 text-xs font-semibold text-accent">
                    1
                  </span>
                  Export the screen PDF from InDesign (or use the print master).
                </li>
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent/10 text-xs font-semibold text-accent">
                    2
                  </span>
                  Choose the issue you are publishing, then upload the matching PDF here.
                </li>
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent/10 text-xs font-semibold text-accent">
                    3
                  </span>
                  The server renders every page; the edition appears at /magazine/flip.
                </li>
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent/10 text-xs font-semibold text-accent">
                    4
                  </span>
                  When the conversion succeeds, that issue becomes the live edition automatically.
                </li>
              </ol>
              <p className="mt-5 rounded-md bg-amber-50 p-3 text-xs text-amber-800">
                Sold adverts go in the ad page links field above. Pages you leave out keep the
                printed page exactly as it is, without an advert badge.
              </p>
            </Card>
          )}
        </div>
      </div>

      <section className="space-y-5">
        <div className="flex items-center justify-between gap-3 border-b pb-3">
          <div>
            <h2 className="text-xl font-serif font-bold">Published editions</h2>
            <p className="text-xs text-muted-foreground">
              Every edition on the server, newest first.
            </p>
          </div>
          <Badge variant="outline">{state.editions.length}</Badge>
        </div>

        {loading ? (
          <div className="py-16 text-center">
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-accent" />
          </div>
        ) : state.editions.length === 0 ? (
          <div className="rounded-xl border-2 border-dashed py-16 text-center text-muted-foreground">
            <BookOpen className="mx-auto mb-3 h-8 w-8 opacity-50" />
            <p className="italic">No editions yet. Upload the first PDF above.</p>
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {state.editions.map((edition) => (
              <Card key={edition.slug} className="overflow-hidden">
                <div className="flex gap-4 p-4">
                  <div className="h-32 w-24 shrink-0 overflow-hidden rounded border bg-muted">
                    {edition.coverImage ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={edition.coverImage}
                        alt={`${edition.issueLabel || edition.title} cover`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-[10px] italic text-muted-foreground">
                        no cover
                      </div>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div className="space-y-2">
                      <h3 className="truncate text-sm font-semibold">
                        {edition.issueLabel || edition.title}
                      </h3>
                      <div className="flex flex-wrap gap-2 text-[10px] uppercase tracking-wider text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <FileText className="h-3 w-3" />
                          {edition.pageCount} pages
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {formatMonth(edition.publishDate)}
                        </span>
                      </div>
                      <p className="truncate font-mono text-[10px] text-muted-foreground">
                        {edition.slug}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="sm" asChild className="gap-1 px-2">
                        <a
                          href={`/magazine/flip/${edition.slug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Open
                        </a>
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="ml-auto h-8 w-8 text-muted-foreground hover:text-destructive"
                        onClick={() => handleDelete(edition)}
                        aria-label={`Delete ${edition.slug}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

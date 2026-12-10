import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Columns2, SlidersHorizontal, ExternalLink } from "lucide-react";

interface BeforeAfterCompareProps {
  beforeImageUrl: string | null;
  afterImageUrl: string | null;
  submittedImageUrl?: string | null;
}

const BeforeAfterCompare = ({
  beforeImageUrl,
  afterImageUrl,
  submittedImageUrl,
}: BeforeAfterCompareProps) => {
  const effectiveBefore = beforeImageUrl || submittedImageUrl || null;
  const [mode, setMode] = useState<"side-by-side" | "slider">("side-by-side");
  const [splitPct, setSplitPct] = useState(50);

  if (!effectiveBefore && !afterImageUrl) {
    return (
      <div className="rounded-lg border border-dashed bg-muted/20 p-6 text-center text-sm text-muted-foreground">
        No repair photographs uploaded yet.
      </div>
    );
  }

  const canSlide = Boolean(effectiveBefore && afterImageUrl);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Before &amp; After Repair Comparison
        </p>
        {canSlide && (
          <div className="inline-flex rounded-md border bg-muted/40 p-0.5">
            <Button
              type="button"
              size="sm"
              variant={mode === "side-by-side" ? "default" : "ghost"}
              className="h-7 px-2.5 text-xs gap-1.5"
              onClick={() => setMode("side-by-side")}
            >
              <Columns2 className="h-3.5 w-3.5" />
              Side by Side
            </Button>
            <Button
              type="button"
              size="sm"
              variant={mode === "slider" ? "default" : "ghost"}
              className="h-7 px-2.5 text-xs gap-1.5"
              onClick={() => setMode("slider")}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Slider
            </Button>
          </div>
        )}
      </div>

      {mode === "slider" && canSlide ? (
        <div className="space-y-2">
          <div className="relative w-full h-64 sm:h-80 rounded-lg overflow-hidden border bg-muted select-none">
            <img
              src={afterImageUrl!}
              alt="After repair"
              className="absolute inset-0 w-full h-full object-cover"
            />
            <div
              className="absolute inset-y-0 left-0 overflow-hidden"
              style={{ width: `${splitPct}%` }}
            >
              <img
                src={effectiveBefore!}
                alt="Before repair"
                className="w-full h-full object-cover max-w-none"
                style={{ width: "100vw" }}
              />
            </div>
            <div
              className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_6px_rgba(0,0,0,0.6)]"
              style={{ left: `${splitPct}%` }}
            />
            <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-secondary/85 text-white text-xs font-semibold">
              Before
            </span>
            <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-accent/90 text-white text-xs font-semibold">
              After
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={splitPct}
            onChange={(e) => setSplitPct(Number(e.target.value))}
            aria-label="Before and after comparison slider"
            className="w-full accent-primary cursor-ew-resize"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-lg border overflow-hidden bg-card">
            <div className="px-3 py-1.5 bg-muted/50 border-b flex items-center justify-between text-xs font-semibold">
              <span>{beforeImageUrl ? "Before Repair" : "Original Reported Photo"}</span>
              {effectiveBefore && (
                <a
                  href={effectiveBefore}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
                >
                  Full <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            {effectiveBefore ? (
              <img
                src={effectiveBefore}
                alt="Before repair"
                className="h-52 w-full object-cover"
              />
            ) : (
              <div className="h-52 flex items-center justify-center text-xs text-muted-foreground">
                No before photo uploaded
              </div>
            )}
          </div>

          <div className="rounded-lg border overflow-hidden bg-card">
            <div className="px-3 py-1.5 bg-accent/10 border-b flex items-center justify-between text-xs font-semibold text-accent">
              <span>After Repair</span>
              {afterImageUrl && (
                <a
                  href={afterImageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
                >
                  Full <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            {afterImageUrl ? (
              <img
                src={afterImageUrl}
                alt="After repair"
                className="h-52 w-full object-cover"
              />
            ) : (
              <div className="h-52 flex items-center justify-center text-xs text-muted-foreground">
                No after photo uploaded yet
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default BeforeAfterCompare;

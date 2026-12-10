import { cn } from "@/lib/utils";

interface CivicTrackLogoProps {
  className?: string;
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
  showTagline?: boolean;
}

const sizeMap = {
  sm: "h-7 w-7",
  md: "h-9 w-9",
  lg: "h-11 w-11",
};

const textSizeMap = {
  sm: "text-lg",
  md: "text-xl",
  lg: "text-2xl",
};

/**
 * CivicTrack brand mark combining a municipal location pin, civic pillar
 * architecture, and a subtle teal tracking indicator.
 */
const CivicTrackLogo = ({
  className,
  size = "md",
  showWordmark = true,
  showTagline = false,
}: CivicTrackLogoProps) => {
  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={cn("shrink-0", sizeMap[size])}
        aria-hidden="true"
      >
        <rect width="64" height="64" rx="14" className="fill-secondary" />
        <path
          d="M32 10C21.5066 10 13 18.5066 13 29C13 41.25 27.25 52.35 30.8 54.95C31.51 55.47 32.49 55.47 33.2 54.95C36.75 52.35 51 41.25 51 29C51 18.5066 42.4934 10 32 10Z"
          className="fill-primary"
        />
        <path
          d="M32 16C24.8203 16 19 21.8203 19 29C19 36.8 27.9 44.6 32 47.7C36.1 44.6 45 36.8 45 29C45 21.8203 39.1797 16 32 16Z"
          fill="#FFFFFF"
        />
        <path
          d="M25 31V26L32 21.5L39 26V31"
          stroke="#0F2544"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M27.5 31V27.5M32 31V26.5M36.5 31V27.5"
          stroke="#0F2544"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <circle cx="32" cy="36" r="3.5" className="fill-accent" />
      </svg>

      {showWordmark && (
        <span className="flex flex-col leading-none">
          <span className={cn("font-bold tracking-tight text-secondary dark:text-foreground", textSizeMap[size])}>
            Civic<span className="text-primary">Track</span>
          </span>
          {showTagline && (
            <span className="text-[11px] font-medium tracking-wide text-muted-foreground mt-0.5">
              Public Issue Platform
            </span>
          )}
        </span>
      )}
    </span>
  );
};

export default CivicTrackLogo;

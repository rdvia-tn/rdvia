import type { ReactNode } from "react";
import { Bougainvillea } from "../components/scene";
import { cx } from "../components/ui";

/** The part of the day in the business's time zone: it sets the sky of the Home banner and its greeting. */
export type Period = "morning" | "afternoon" | "evening" | "night";

export function periodAt(now: number, timeZone: string): Period {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone }).format(now));
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  if (hour >= 18 && hour < 22) return "evening";
  return "night";
}

/** The sky per part of the day. Dark mode always shows the night sky. */
const SKY: Record<Period, string> = {
  morning: "from-brand-100 via-brand-50 to-dusk-50",
  afternoon: "from-brand-200 via-brand-50 to-white",
  evening: "from-dusk-200 via-dusk-100 to-dusk-300",
  night: "from-night via-night-2 to-night-3",
};

/** The sun (or the moon at night): how high it sits on wide screens, and its colour. */
const SUN: Record<Period, string> = {
  morning: "sm:top-16 from-petal to-dusk-300",
  afternoon: "sm:top-6 from-white to-petal",
  evening: "sm:top-20 from-dusk-50 to-dusk-300",
  night: "sm:top-8 from-white to-petal",
};

/**
 * The top of Home: the Sidi Bou Said coast at the current time of day, with the greeting and the day's actions on the
 * sky. The sun rises, the waves sway, a boat sails in and two gulls cross, once, on arrival (under five seconds, so
 * nothing keeps moving beside the content; nothing moves with reduced motion). Decorative except its text.
 */
export function HomeScene({ period, children }: { period: Period; children: ReactNode }) {
  const night = period === "night";
  return (
    <section
      className={cx(
        "relative isolate overflow-hidden rounded-3xl shadow-lift ring-1 ring-ink-200/70 [--dir:1] rtl:[--dir:-1]",
        "motion-safe:animate-fade-up",
        night ? "text-white" : "text-ink-900",
        "dark:text-ink-900",
      )}
    >
      {/* The sky. */}
      <div
        aria-hidden
        className={cx(
          "absolute inset-0 -z-10 bg-linear-to-b",
          SKY[period],
          "dark:from-night dark:via-night-2 dark:to-night-3",
        )}
      />
      {/* Stars at night (and always in dark mode). */}
      <div aria-hidden className={cx("absolute inset-0 -z-10", night ? "block" : "hidden dark:block")}>
        {STARS.map(([x, y, s]) => (
          <span
            key={`${String(x)}-${String(y)}`}
            className="absolute rounded-full bg-white/80"
            style={{ insetInlineStart: `${String(x)}%`, top: `${String(y)}%`, width: s, height: s }}
          />
        ))}
      </div>
      {/* The sun, rising into place. */}
      <span
        aria-hidden
        className={cx(
          // Small screens: on the horizon, half behind the sea, clear of the text. Wider: up in the sky.
          "absolute end-[12%] bottom-14 -z-10 size-16 rounded-full bg-linear-to-b sm:bottom-auto sm:end-[16%] sm:size-20",
          "motion-safe:animate-sunrise",
          SUN[period],
          "dark:from-white dark:to-petal dark:sm:top-8",
        )}
      />
      {/* Two gulls crossing the sky. */}
      <svg
        aria-hidden
        focusable="false"
        viewBox="0 0 60 20"
        className={cx(
          "absolute start-[42%] top-8 -z-10 hidden w-14 motion-safe:animate-fly sm:block dark:stroke-white/60",
          night ? "stroke-white/60" : "stroke-ink-700/60",
        )}
      >
        <path d="M2 10q6-7 12 0q6-7 12 0" className="fill-none" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M36 6q4-5 8 0q4-5 8 0" className="fill-none" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
      {/* A whitewashed village with a blue dome on the far shore (wide screens). */}
      <Village className="absolute end-[3%] bottom-[4.25rem] -z-10 hidden w-64 sm:block lg:w-72" />
      {/* The sea, its waves and a boat. */}
      <div aria-hidden className="absolute inset-x-0 bottom-0 -z-10 h-20 bg-linear-to-b from-sea-500 to-sea-900">
        <svg
          viewBox="0 0 400 16"
          preserveAspectRatio="none"
          focusable="false"
          className="absolute inset-x-0 -top-3 h-4 w-[200%] fill-sea-500 motion-safe:animate-sway"
        >
          <path d="M0 8q25-8 50 0t50 0 50 0 50 0 50 0 50 0 50 0 50 0V16H0Z" />
        </svg>
        <span className="absolute inset-x-0 top-5 h-px bg-white/25" />
        <span className="absolute inset-x-[10%] top-10 h-px bg-white/15" />
      </div>
      <svg
        aria-hidden
        focusable="false"
        viewBox="0 0 48 40"
        className="absolute end-[30%] bottom-11 -z-10 w-12 motion-safe:animate-sail rtl:-scale-x-100"
      >
        <path d="M24 4v26" className="stroke-ink-900/70" strokeWidth="1.5" />
        <path d="M25 6c10 6 14 14 14 22H25Z" className="fill-white" />
        <path d="M23 10c-6 5-9 11-9 18h9Z" className="fill-bloom-100" />
        <path d="M8 31h34l-5 6H13Z" className="fill-brand-900 dark:fill-ink-200" />
      </svg>
      <Bougainvillea className="pointer-events-none absolute -end-6 -top-5 -z-10 w-24 -scale-x-100 rtl:scale-x-100 sm:w-44" />

      {/* From sm up the text stops before the sun or moon (end 16%, 80px wide), so it never sits on it (WCAG 1.4.3). */}
      <div className="relative px-6 pt-8 pb-28 sm:px-8 sm:pe-[calc(16%+6rem)]">{children}</div>
    </section>
  );
}

/** Houses on a hill: white cubes (white in both themes, like moonlit walls at night), blue doors and windows, a dome and a minaret. Mirrored in Arabic with the rest. */
function Village({ className }: { className?: string }) {
  const houses = [
    [40, 52, 26, 22],
    [64, 44, 30, 30],
    [92, 50, 22, 24],
    [138, 40, 30, 34],
    [166, 50, 26, 24],
    [190, 46, 30, 28],
    [218, 54, 22, 20],
  ] as const;
  return (
    <svg viewBox="0 0 260 90" aria-hidden focusable="false" className={className}>
      <path d="M0 90C30 62 70 52 120 54s100 6 140 18V90Z" className="fill-ink-100 dark:fill-ink-300" />
      <rect x="116" y="18" width="10" height="40" className="fill-white" />
      <path d="M115 18a6 6 0 0 1 12 0Z" className="fill-brand-600" />
      {houses.map(([x, y, w, h]) => (
        <g key={`${String(x)}-${String(y)}`}>
          <rect x={x} y={y} width={w} height={h} rx="1.5" className="fill-white" />
          <rect x={x + w / 2 - 3} y={y + h - 9} width="6" height="9" rx="3" className="fill-brand-700" />
          <rect x={x + 4} y={y + 5} width="4" height="4" rx="1" className="fill-brand-600" />
        </g>
      ))}
      <path d="M138 40a15 13 0 0 1 30 0Z" className="fill-brand-600" />
    </svg>
  );
}

/** Where the stars are: [inline-start %, top %, size px]. */
const STARS = [
  [8, 14, 2],
  [18, 32, 1.5],
  [27, 10, 1.5],
  [44, 24, 2],
  [52, 8, 1.5],
  [61, 30, 1.5],
  [72, 12, 2],
  [90, 34, 1.5],
] as const;

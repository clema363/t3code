import type { IssueBoardColumn } from "@t3tools/contracts/issue";
import type { ProjectIconColor } from "@t3tools/contracts/project";

import { cn } from "~/lib/utils";

import { projectIconColorClassName } from "../../projectIconColors";

/** How much of the disc is filled, so a column reads as progress before its name does. */
const PROGRESS: Partial<Record<IssueBoardColumn, number>> = {
  spec: 0.25,
  "in-progress": 0.5,
  review: 0.75,
};
const PIE_LENGTH = 2 * Math.PI * 2;

export function IssueColumnGlyph({
  column,
  color,
  className,
}: {
  readonly column: IssueBoardColumn;
  readonly color: ProjectIconColor;
  readonly className?: string;
}) {
  const progress = PROGRESS[column];
  const mark =
    column === "done"
      ? "m4.5 7.2 1.8 1.8 3.4-3.7"
      : column === "canceled"
        ? "m5 5 4 4m0-4-4 4"
        : null;
  return (
    <svg
      aria-hidden
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("size-3.5 shrink-0", projectIconColorClassName(color), className)}
    >
      <circle
        cx={7}
        cy={7}
        r={6}
        fill={mark === null ? "none" : "currentColor"}
        strokeDasharray={column === "backlog" ? "1.2 2.57" : undefined}
      />
      {progress === undefined ? null : (
        <circle
          cx={7}
          cy={7}
          r={2}
          strokeWidth={4}
          strokeLinecap="butt"
          strokeDasharray={`${PIE_LENGTH * progress} ${PIE_LENGTH}`}
          transform="rotate(-90 7 7)"
        />
      )}
      {mark === null ? null : <path d={mark} className="stroke-card" />}
    </svg>
  );
}

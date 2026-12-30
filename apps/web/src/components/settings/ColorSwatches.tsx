import type { ProjectIconColor } from "@t3tools/contracts/project";
import { useMessages } from "gt-react";

import { cn } from "~/lib/utils";

import { PROJECT_ICON_COLORS } from "../../projectIconColors";

export function ColorSwatches({
  label,
  value,
  onValueChange,
}: {
  readonly label: string;
  readonly value: ProjectIconColor;
  readonly onValueChange: (color: ProjectIconColor) => void;
}) {
  const m = useMessages();
  return (
    <div className="flex flex-wrap" role="group" aria-label={label}>
      {PROJECT_ICON_COLORS.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-label={m(option.label)}
          aria-pressed={value === option.value}
          className="flex size-6 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={() => onValueChange(option.value)}
        >
          <span
            className={cn(
              "size-3.5 rounded-full",
              option.swatchClassName,
              value === option.value &&
                "ring-2 ring-foreground/80 ring-offset-2 ring-offset-popover",
            )}
          />
        </button>
      ))}
    </div>
  );
}

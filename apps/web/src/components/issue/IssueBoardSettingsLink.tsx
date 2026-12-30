import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { Settings2Icon } from "lucide-react";

import { useProjectSettingsKey } from "../settings/useSettingsProjectGroups";
import { Button } from "../ui/button";

/** Opens the settings of the project whose board is shown. */
export function IssueBoardSettingsLink({
  project,
}: {
  project: { readonly id: ProjectId; readonly environmentId: EnvironmentId };
}) {
  const gt = useGT();
  const key = useProjectSettingsKey()(project.environmentId, project.id);
  if (key === undefined) return null;
  return (
    <Button
      size="icon"
      variant="outline"
      aria-label={gt`Configure the board`}
      render={
        <Link
          to="/settings/projects"
          search={{ project: key, machine: undefined }}
          hash="project-issues"
        />
      }
    >
      <Settings2Icon aria-hidden />
    </Button>
  );
}

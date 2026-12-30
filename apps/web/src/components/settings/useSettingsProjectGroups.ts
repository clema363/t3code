import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";
import { useClientSettings } from "../../hooks/useSettings";
import { buildSidebarProjectSnapshots } from "../../sidebarProjectGrouping";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useProjects } from "../../state/entities";

export function useSettingsProjectGroups() {
  const projects = useProjects();
  // Avoid object selector identities that rebuild groups and every settings row on each write.
  const sidebarProjectGroupingMode = useClientSettings(
    (settings) => settings.sidebarProjectGroupingMode,
  );
  const sidebarProjectGroupingOverrides = useClientSettings(
    (settings) => settings.sidebarProjectGroupingOverrides,
  );
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const m = useMessages();
  const labels = new Map(environments.map((entry) => [entry.environmentId, entry.label]));
  return buildSidebarProjectSnapshots(
    {
      projects,
      settings: { sidebarProjectGroupingMode, sidebarProjectGroupingOverrides },
      primaryEnvironmentId,
      resolveEnvironmentLabel: (id) => labels.get(id) ?? null,
    },
    m,
  ).sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** Finds the key that `/settings/projects` opens a project by. */
export function useProjectSettingsKey() {
  const groups = useSettingsProjectGroups();
  return (environmentId: EnvironmentId, projectId: ProjectId) =>
    groups.find((group) =>
      group.memberProjects.some(
        (member) => member.environmentId === environmentId && member.id === projectId,
      ),
    )?.projectKey;
}

import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { clearProjectSettingsOverrides } from "@t3tools/shared/projectSettings";

import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useServerConfigs } from "../../state/entities";

/** One project's own value of an issue setting; `null` goes back to the environment's. */
export function useProjectIssueSetting<
  Key extends
    | "issueBoardColumns"
    | "issueBoardHiddenColumns"
    | "issueBoardColumnColors"
    | "issueFields"
    | "issueTemplate",
>(environmentId: EnvironmentId, projectId: ProjectId, key: Key) {
  const settings = useServerConfigs().get(environmentId)?.settings;
  const update = useUpdateEnvironmentSettings(environmentId);
  if (settings === undefined) return null;
  const overrides = settings.projectSettingsOverrides[projectId];
  return {
    value: (overrides?.[key] ?? settings[key]) as ServerSettings[Key],
    inherited: settings[key],
    save: (next: ServerSettings[Key] | null, onSaved?: () => void) =>
      update(
        {
          projectSettingsOverrides: {
            [projectId]:
              next === null
                ? clearProjectSettingsOverrides(settings, projectId, [key])
                : { ...overrides, [key]: next },
          },
        },
        onSaved && { onSaved },
      ),
  };
}

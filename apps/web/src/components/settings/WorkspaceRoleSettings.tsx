import { WorkspaceRole } from "@t3tools/contracts/workspaceRole";
import { useGT, useMessages } from "gt-react";

import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { WORKSPACE_ROLES } from "../workspaceRole/workspaceRoles";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

export function WorkspaceRoleSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const role = useScopedSettings((settings) => settings.workspaceRole);
  const mixed = useScopedSettingsMixed(["workspaceRole"]);
  const updateSettings = useUpdateScopedSettings();

  return (
    <SettingsRow
      serverScoped
      settingKeys={["workspaceRole"]}
      {...searchableSetting("workspace-role")}
      description={gt`Product Owners and Business Analysts work on issues with Claude or Codex and only read the code. Tech Leads and Developers have every tool.`}
      control={
        <Select
          value={mixed ? null : role}
          onValueChange={(value) => {
            if (value !== null) updateSettings({ workspaceRole: value });
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Role`}>
            <SelectValue>
              {(value: WorkspaceRole | null) =>
                value !== null
                  ? m(WORKSPACE_ROLES[value].label)
                  : mixed
                    ? gt({ context: "values differ across targets" })`Mixed`
                    : gt({ context: "role in a team" })`Not chosen`
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {WorkspaceRole.literals.map((value) => (
              <SelectItem key={value} value={value}>
                {m(WORKSPACE_ROLES[value].label)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

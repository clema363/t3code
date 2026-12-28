import { useAtomValue } from "@effect/atom-react";
import { useLocation } from "@tanstack/react-router";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WorkspaceRole } from "@t3tools/contracts/workspaceRole";
import { T, useGT, useMessages } from "gt-react";
import { ClipboardListIcon, CodeXmlIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { primaryServerConfigAtom } from "../../state/server";
import { environmentSession, useEnvironmentScope } from "../../state/session";
import { useReadOnlyWorkspaceRole } from "../../state/workspaceRole";
import { DiscoveryList, DiscoveryListRow } from "../ui/discovery-list";
import { StandalonePage, StandalonePageHeader } from "../ui/standalone-page";
import { WORKSPACE_ROLES } from "./workspaceRoles";

/** Asks for the person's role on this machine's server before showing the app. */
export function WorkspaceRoleGate({ children }: { readonly children: ReactNode }) {
  const environmentId = useAtomValue(
    primaryServerConfigAtom,
    (config) => config?.environment.environmentId ?? null,
  );
  const unset = useAtomValue(
    primaryServerConfigAtom,
    (config) => config !== null && config.settings.workspaceRole === null,
  );
  const canChoose = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  // Settings stays reachable, so a choice that cannot be saved never locks anyone out.
  const inSettings = useLocation({
    select: (location) => location.pathname.startsWith("/settings"),
  });

  return (
    <>
      <SessionRoleSync environmentId={environmentId} />
      {environmentId !== null && unset && canChoose && !inSettings ? (
        <WorkspaceRolePage environmentId={environmentId} />
      ) : (
        children
      )}
    </>
  );
}

function SessionRoleSync({ environmentId }: { readonly environmentId: EnvironmentId | null }) {
  const readOnly = useReadOnlyWorkspaceRole(environmentId);
  const synced = useRef(readOnly);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the session is read over HTTP, so a role changed in any window must be fetched again
  useEffect(() => {
    if (environmentId === null || synced.current === readOnly) return;
    synced.current = readOnly;
    appAtomRegistry.refresh(environmentSession.sessionStateAtom(environmentId));
  }, [environmentId, readOnly]);
  return null;
}

function WorkspaceRolePage({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const [saving, setSaving] = useState(false);

  return (
    <StandalonePage>
      <StandalonePageHeader
        title={<T>What is your role?</T>}
        description={
          <T>T3 Code shows the tools that fit it. You can change it later in Settings.</T>
        }
      />
      <div className="mt-5" role="group" aria-label={gt`Role`}>
        <DiscoveryList>
          {WorkspaceRole.literals.map((role) => {
            const { label, description } = WORKSPACE_ROLES[role];
            const Icon =
              role === "tech-lead" || role === "developer" ? CodeXmlIcon : ClipboardListIcon;
            return (
              <DiscoveryListRow
                key={role}
                icon={<Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                title={m(label)}
                description={m(description)}
                disabled={saving}
                onClick={() => {
                  setSaving(true);
                  updateSettings({ workspaceRole: role }, { onFailed: () => setSaving(false) });
                }}
              />
            );
          })}
        </DiscoveryList>
      </div>
    </StandalonePage>
  );
}

import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  isReadOnlyWorkspaceRole,
  workspaceRoleAllowsDriver,
} from "@t3tools/contracts/workspaceRole";
import * as Atom from "effect/reactivity/Atom";

import { providersByEnvironmentIgnoringCheckedAtAtom, serverEnvironment } from "./server";

/** Whether the person's role on this environment only reads code. False until its config loads. */
export function useReadOnlyWorkspaceRole(environmentId: EnvironmentId | null): boolean {
  return useAtomValue(serverEnvironment.configValueAtom(environmentId), (config) =>
    isReadOnlyWorkspaceRole(config?.settings.workspaceRole),
  );
}

/** The server runs every turn of these roles in this mode, whatever the thread asks for. */
const READ_ONLY_ROLE_RUNTIME_MODES: ReadonlyArray<RuntimeMode> = ["approval-required"];

const usableProvidersByEnvironmentAtom = Atom.make((get) => {
  const all = get(providersByEnvironmentIgnoringCheckedAtAtom);
  const usable = new Map<EnvironmentId, ReadonlyArray<ServerProvider>>();
  let filtered = false;
  for (const [environmentId, providers] of all) {
    const role = get(serverEnvironment.settingsValueAtom(environmentId))?.workspaceRole;
    if (!isReadOnlyWorkspaceRole(role)) {
      usable.set(environmentId, providers);
      continue;
    }
    filtered = true;
    usable.set(
      environmentId,
      providers
        .filter(({ driver }) => workspaceRoleAllowsDriver(role, driver))
        .map((provider) => ({ ...provider, supportedRuntimeModes: READ_ONLY_ROLE_RUNTIME_MODES })),
    );
  }
  return filtered ? usable : all;
}).pipe(Atom.withLabel("web-usable-providers-by-environment"));

/** Provider statuses across environments, cut to the agents and modes the person's role can run. */
export function useUsableProvidersByEnvironment() {
  return useAtomValue(usableProvidersByEnvironmentAtom);
}

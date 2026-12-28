import type { WorkspaceRole } from "@t3tools/contracts/workspaceRole";
import { msg } from "gt-react";

const READS_CODE = msg("Works on issues with AI. The code stays read-only.");
const WRITES_CODE = msg("Works on issues and on the code, with every tool.");

export const WORKSPACE_ROLES = {
  "product-owner": { label: msg("Product Owner"), description: READS_CODE },
  "business-analyst": { label: msg("Business Analyst"), description: READS_CODE },
  "tech-lead": { label: msg("Tech Lead"), description: WRITES_CODE },
  developer: { label: msg("Developer"), description: WRITES_CODE },
} satisfies Record<WorkspaceRole, { readonly label: string; readonly description: string }>;

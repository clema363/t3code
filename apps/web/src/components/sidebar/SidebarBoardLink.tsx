import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { Columns3Icon } from "lucide-react";
import { memo } from "react";

import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { useIssuesSupported } from "../../state/environments";
import { ISSUE_BOARD_PREFERENCES, readIssueListPreferences } from "../issue/issueListPreferences";
import { SidebarMenuButton, useSidebarMobile } from "../ui/sidebar";

export const SidebarBoardLink = memo(function SidebarBoardLink() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const [hiddenEntries] = useHiddenNavigationEntries();
  const issuesSupported = useIssuesSupported();
  const isOpen = useLocation({
    select: ({ pathname, search }) =>
      pathname === "/issues" && "view" in search && search.view === "board",
  });
  if (!issuesSupported || hiddenEntries.includes("issues")) return null;
  return (
    <SidebarMenuButton
      type="button"
      className="mt-1"
      isActive={isOpen}
      aria-current={isOpen ? "page" : undefined}
      onClick={() => {
        if (isMobile) setOpenMobile(false);
        void navigate({
          to: "/issues",
          search: { ...readIssueListPreferences(), ...ISSUE_BOARD_PREFERENCES },
        });
      }}
    >
      <Columns3Icon />
      <span>{gt`Kanban`}</span>
    </SidebarMenuButton>
  );
});

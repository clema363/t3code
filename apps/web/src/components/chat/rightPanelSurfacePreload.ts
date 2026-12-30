import { preloadChunk } from "../../lib/chunkReloadGuard";
import { lazyPanel } from "../../lib/lazyPanel";
import type { RightPanelSurface } from "../../rightPanelStore";

export const loadPullRequestDetailPanel = () =>
  import("../pullRequest/PullRequestDetailPanel").then((module) => ({
    default: module.PullRequestDetailPanel,
  }));

export function preloadPullRequestDetailPanel(): void {
  preloadChunk(loadPullRequestDetailPanel);
}

export const IssueDetailPanel = lazyPanel(async () => ({
  default: (await import("../issue/IssueDetailPanel")).IssueDetailPanel,
}));
export const preloadIssueDetailPanel = IssueDetailPanel.preload;

export const ProjectIssuesPanel = lazyPanel(async () => ({
  default: (await import("../issue/ProjectIssuesPanel")).ProjectIssuesPanel,
}));
export const preloadProjectIssuesPanel = ProjectIssuesPanel.preload;

export const ThreadPullRequestsPanel = lazyPanel(async () => ({
  default: (await import("../pullRequest/ThreadPullRequestsPanel")).ThreadPullRequestsPanel,
}));
export const preloadThreadPullRequestsPanel = ThreadPullRequestsPanel.preload;

export function preloadRightPanelSurface(kind: RightPanelSurface["kind"]): void {
  switch (kind) {
    case "pull-request":
      preloadPullRequestDetailPanel();
      return;
    case "issue":
      preloadIssueDetailPanel();
      return;
    case "issues":
      preloadProjectIssuesPanel();
      return;
    case "pull-requests":
      preloadThreadPullRequestsPanel();
      return;
    default:
      return;
  }
}

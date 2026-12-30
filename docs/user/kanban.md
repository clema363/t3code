# Kanban, Jira and team roles

This version of T3 Code works with GitHub, GitLab, Jira Cloud and Jira Data Center. The other hosts in [Git, diffs and pull requests](./source-control.md) are not offered.

## Issues

Click **Kanban** at the bottom of the sidebar (**Issues** on mobile), or choose **Open issues** in the command palette. On web and desktop, **Kanban** opens a board. Switch to **List** at the top of the page. Remote writes require `source-control:write`. GitHub and GitLab issues need no setup. In **Settings → Source control & issues** connect:

- **Jira Cloud** with site, email and [API token](https://id.atlassian.com/manage-profile/security/api-tokens), then bind projects. Service Management comments default to **Internal note**. Choose **Reply to customer** for a public reply.
- **Jira Data Center**: Connect your server's address and a personal access token in the same place, then bind Jira projects.
- **Board**: Switch the page to **Board** to see issues as Backlog, Spec, To do, In progress, Review, Done and Canceled, and drag a card to move the issue in its tracker. The board follows your Jira workflow: a move Jira does not allow is refused. With several projects, pick the project next to the page title.
- **Board columns per project**: Open **Settings → Projects**, pick the project, and go to **Issues and Kanban** (or click **Configure the board** on the Kanban). Under **Kanban columns**, choose the columns you use; the others are listed under **Hidden columns** to the right of the board with their issue count, as empty columns are. Click one to show it, drop a card on it to move the issue there, or pick **Hide column** in a column's **⋯** menu. Click **+** on a column to write a new issue with an agent. Under **Column colors**, click a column to pick its color. Each Jira status goes to a column by its name. To change that, click **Configure** next to the Jira project's statuses.
- **Write issues with an agent**: Start a thread on the project and say what you need, or click **Refine** on an issue. The agent reads the code, asks what is unclear, and shows a draft that follows the project's issue template. It creates or updates the issue once you agree. Product Owners and Business Analysts also approve the exact text before each change to an issue.
- **Jira fields per project**: In the same section, **Jira fields to show** picks which Jira fields the project's issues show, custom fields such as story points or sprint included. Type, priority and due date show until you change it. Labels and assignees always show. A due date that has passed turns red. Open an issue and click a value to change it: type, priority, dates, numbers, short text and choice lists can be changed, if your Jira account may edit them. Other fields, such as the sprint, are changed in Jira.
- **Issue template**: In the same **Issues and Kanban** section, click **Configure** next to **Issue template**.
- **Browse beside a thread**: On web and desktop, open the right panel's **+** menu and pick **Issues** to list the project's open issues. Search there also finds closed ones. Click an issue to open it beside the conversation.
- **Link to threads**: Name one of the project's issues in a message, such as `SHOP-3`, and it shows in the thread's details panel. You can also click **Link to this thread** on an issue beside a thread (or let agents call `link_issue`) to track it in **Linked items**.

In the composer on web and desktop, type `#` to pick one of the project's open issues, or type an issue key or a search term.

## Team roles

On first launch, T3 Code asks for your role. Change it anytime in **Settings → General → Role**.

- **Product Owner** and **Business Analyst** work on issues and only read the code. Threads run with Claude or Codex, always in **Supervised**, and nothing can approve a file change. The terminal, commits, and pull request changes are off. You can still clone a project, pull its latest changes, and create, edit, or comment on issues. Agents ask before they change an issue. T3 Code opens on the [issue board](#issues) instead of a new thread.
- **Tech Lead** and **Developer** have every tool.

A role prevents mistakes; it is not access control, since anyone using the app can change it. To enforce read-only code, also give those people read-only access to the Git repository.

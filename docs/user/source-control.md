# Git, diffs and pull requests

## Connect an account

Install Git and sign in on the machine running your agents. Enable the host in **Settings → Source control & issues** and choose **Rescan**. Git clone, fetch and push need their own SSH or HTTPS credentials.

| Host   | Sign in                                                                                                                                                         |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub | [`gh`](https://cli.github.com/) 2.81.0+ → `gh auth login`, a saved token or `GH_TOKEN`. For Enterprise use `--hostname` or `GH_ENTERPRISE_TOKEN` and `GH_HOST`. |
| GitLab | [`glab auth login`](https://gitlab.com/gitlab-org/cli)                                                                                                          |

### Several GitHub accounts

Update all clients first. On web or desktop select a `gh` account per owner in **Source control & issues → GitHub** or per repository in project **Source control**. Saved tokens and `GH_TOKEN` override these choices. Otherwise T3 tries repository, owner, host, then active `gh` login.

Restart agent sessions after switching and verify the account before writing. Explicit provider credentials, external OpenCode, Grok Build, Copilot and Enterprise Server can use different logins. See [Copilot](./providers-copilot.md).

## Show Git actions

On web and desktop enable **Settings → Appearance → Thread details → Git actions**. Canceling a push leaves completed commits and any accepted push in place.

## Start, clone, or publish a project

Choose **Add Project** to select a host or paste a Git URL. **New project** initializes a repository under `~/.t3/projects`. For a local repo without a remote, **Git actions → Publish Repository** adds `origin` and pushes your commits.

## Review turn changes

On web or desktop open **Diff** in the right panel. In the source picker choose **Latest turn** or **Turn** and a number. Select lines and leave comments, then send the collected feedback from the composer. These comments go to the agent.

- **Uncommitted** shows working changes. **Changes** compares against the base branch. **Commits** lists up to 100 recent local commits. Use the repository picker for [multi-repo projects](./multi-repo-projects.md).
- Search loaded files with `Cmd/Ctrl+F`. Change layout, colors or whitespace handling in **Settings → Diffs & pull requests**.
- Open workspace files from the diff or chat. Edits save automatically and require `filesystem:write` remotely. Outside files are read-only. Use **Open in panel** to keep a file beside chat.

## Create, review, and merge pull requests

Use **Git actions** to commit, push and open a PR. In **Pull requests**, draft comments stay local until submitted. **Load new commits** before submitting or merging if the branch changed. On mobile choose **Work on PR** to start a worktree on that branch.

- Enable **Settings → Source control & issues → Review guides**, then **Guide → Write guide** for a Claude or Codex walkthrough. Use **Rewrite guide** after pushes.
- To route PRs through another machine signed into the same account, enable **Settings → Environments → Pull request sharing** (**Pull request routing** on mobile) on both. Grant **Read and act** only to machines you control.

## Linked pull requests and watching

Manage PRs in **Linked items**. Ask the parent agent to watch a PR or toggle the eye in thread details. Required checks passing, failures, approval requests, reviews, comments, conflicts and merge or closure can wake the agent. Toggle off to stop watching without stopping the thread.

Watching also ends on merge, close, Stop, settlement, archive, ten consecutive comment-only wakes or eight consecutive read failures. Unsupported hosts can save links without tracking status.

## GitHub stacks

**Merge stack** includes every open layer below the selected PR. **Rebase stack** rewrites remote branches bottom-up and can restart checks. It leaves your checkout alone.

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

## Troubleshooting

- **Background fetch or start from origin cannot authenticate, but `git fetch` works**: These fetches never prompt, so T3 Code clears `GIT_ASKPASS` for them. For a noninteractive helper, set both `GIT_ASKPASS` to the helper path and `T3CODE_GIT_PRESERVE_ASKPASS=1` on the host, then restart. This preserves only Git’s helper. SSH prompts and interactive Git Credential Manager dialogs stay disabled, including on Windows. See [service.env](./background-service.md#configure-the-service-environment).
- **Fork PR badge missing**: Set upstream with `git branch --set-upstream-to=<remote>/<branch>`.

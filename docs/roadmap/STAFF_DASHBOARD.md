> **Status (19 December 2026):** built on the `staff-dashboard` branch. Everything below is implemented except what is marked as a placeholder in the README (Documents, Appeals). This file is the original brief, kept for reference.

<!-- Saved 2026-12-17 for a later build. Nothing in this file is implemented yet. -->
# Roadmap: full staff dashboard (spec as given, plus Documents addition)

Status: **not started.** Build on the existing portal in `src/worker/staff*.mjs` (OAuth, live role checks, sessions, CSRF) and the LoungeBot backend (`issue`, `edit`, `addNote` in `src/worker/moderation.mjs`). Do not rebuild authentication.

## Reuse points found when this was first read

- Moderation actions: `issue(ctx, { action, actor:{id,username,rank}, target:{id,username,avatar,bot}, reason, duration, attachments, link })`, `edit(...)`, `addNote(...)`. Ranks come from `permissions.mjs` (`rankOf`); the portal would map Moderator ranks onto those.
- Evidence tables, `moderation_edits` (JSON change history) and `audit_log` already hold what `/timeline` needs.
- Evidence images are only accepted from Discord's CDN today (`evidence.mjs`), so dashboard commands would take evidence links, or a direct-upload path must be added.
- Public modlog page and evidence route already exist in `web.mjs`; the staff version at `staff.devlounge.cc/modlogs/<id>` must share the same record.
- Role IDs stay only in `config/*.ts`. Page and action permissions should be a new config mapping, not new IDs.
- Open decisions to settle first: whether Department Head and Equity see every section or only Administrator does; whether Administrators may approve submissions or only view them; how blog cover images are stored (URL or upload).

---

# Part 1: Full staff dashboard brief

# DevLounge Staff Portal — Full Staff Dashboard

Build the full internal staff management dashboard for DevLounge at:

`staff.devlounge.cc`

This is the next phase of the existing DevLounge Staff Portal.

You must extend the existing authentication, Discord OAuth, role verification, department detection and session infrastructure.

Do not rebuild authentication from scratch.

The portal will become the central workspace for DevLounge staff members, with departmental tools, assigned tasks, event management, approvals, moderation tools and internal records.

This is a production-oriented implementation. All functionality must work with persistent database storage.

---

# 1. Core Design & Experience

## Overall design

The dashboard should feel like a combination of Discord, Linear and a modern community management platform.

It must retain DevLounge's branding:

- Near-black backgrounds.
- Electric-blue accents.
- White typography.
- Subtle gradients.
- Clean, modern interface.
- Subtle hover effects.
- Smooth transitions.
- Minimal but meaningful animations.

Do not make it look like a generic corporate admin dashboard.

## Layout

Use a three-part layout:

1. Sidebar on the left.
2. Main workspace in the center.
3. Optional contextual panels or modals where appropriate.

### Sidebar

The sidebar should have:

**Top section**
- DevLounge logo.
- Staff Portal label.
- Current user's Discord avatar and username.

**Department categories**

Make categories expandable and collapsible, similar to Discord's server channel categories.

Initially, there are two categories:

- Moderator
- Event Team

Each category contains its respective pages.

Only display categories the authenticated user has permission to access.

The sidebar should remain persistent while navigating between pages.

Use a responsive mobile layout with a collapsible navigation drawer.

---

# 2. Welcome Experience

Every time a staff member enters the dashboard, determine whether they should receive the welcome experience.

## Initial loading screen

When the dashboard is loaded, display a branded loading screen.

Duration: approximately 500–1000 milliseconds.

Use:
- DevLounge logo.
- Subtle animated loading indicator.
- Dark background.
- Blue accent animation.

Avoid making the loading screen unnecessarily long.

## Welcome Back screen

After loading, display:

"Welcome Back, {name}!"

Show the user's Discord avatar and a subtle animation.

After a short moment, transition into the dashboard.

### Frequency restriction

This experience should only happen when a user returns after approximately 4–5 hours of inactivity.

Implement this using a server-managed last-activity or last-visit timestamp.

Rules:

- First visit: Show the welcome experience.
- Returning within 4 hours: Skip the welcome screen.
- Returning after 4–5 hours: Show it again.
- Refreshing the page must not repeatedly trigger it.
- Navigating between dashboard pages must not trigger it.
- A persistent authenticated session must remain valid independently of this welcome experience.

Use a configurable threshold, initially 4.5 hours.

---

# 3. Assigned Tasks — Main Landing Page

This is the first thing staff members should see after the welcome experience.

The homepage should prominently display an **Assigned Tasks** panel.

Show:
- Number of incomplete tasks.
- Number of completed tasks.
- Most recent assigned tasks.
- Who assigned them.
- Their department.
- Assignment date.

Make the panel clickable.

## Assigned Tasks window

When clicked, open a dedicated task window containing two sections.

### Incomplete

Display each task in this format:

"Incomplete:

Task #X was assigned to you by [Staff Member] with respect to the [Department Name] department."

Requirements:

- Task #X must link to the task details.
- Staff member's name must link to their staff profile or relevant internal profile.
- Department name should be displayed clearly.
- Show assignment date.
- Show current status.

### Complete

Display completed tasks in this format:

"Complete:

Task #X was completed by you."

The word "you" must be clickable.

When clicked, open the task details, showing:

- Original task description.
- Task assigned by.
- Department.
- Assignment date.
- Completion timestamp.
- Completion status.
- Any completion notes.

Keep completed tasks accessible instead of deleting them.

## Task details page

Every task must have its own persistent record.

Include:

- Task title.
- Task description.
- Assigned staff member.
- Assigned by.
- Department.
- Creation date.
- Due date, if provided.
- Current status.
- Completion date.
- Completion notes.

Provide a **Mark Done** button for incomplete tasks.

When clicked:

1. Ask for optional completion notes.
2. Confirm completion.
3. Update the task status.
4. Record the completion timestamp.
5. Record who completed it.
6. Move it into the Complete section.

Only the assigned staff member and authorized senior staff should be able to modify a task's status.

---

# 4. Task Assignment System

Available to:

- Senior Moderator
- Head Moderator
- Senior Event Team
- Head Event Team

Create an **Assign Tasks** page under both departments.

The interface should allow authorized senior staff to:

- Select a staff member.
- Enter task title.
- Enter task description.
- Select the relevant department.
- Set an optional deadline.
- Assign the task.

Only assign tasks to staff members who belong to the relevant department.

After assignment:

- Create a task in the database.
- Notify the assigned person.
- Display the task in their Assigned Tasks panel.
- Record who assigned it.
- Record when it was assigned.

Task notifications should eventually support Discord notifications. Design the system so this can be connected to LoungeBot.

Senior staff must be able to view tasks they have assigned.

Head staff should have oversight of departmental tasks.

Do not allow ordinary staff to assign tasks to themselves or other staff.

---

# 5. MODERATOR DEPARTMENT

Access roles:

- Trial Moderator
- Moderator
- Senior Moderator
- Head Moderator

Use the existing centralized Discord role configuration.

Do not hardcode role IDs.

Create the following sidebar category:

## Moderator

### A. Commands

Create a page called **Commands**.

This page allows authorized moderators to execute moderation commands through the dashboard.

The commands available here should include the existing LoungeBot moderation functionality:

- Warn
- Mute
- Ban
- Note
- Edit moderation records

Additionally, implement:

`/timeline <modlog-id>`

This command must be accessible through the dashboard even if it is not available as a Discord command.

The timeline command retrieves the complete internal history of a particular moderation record.

Display:

- Initial moderation action.
- Original reason.
- Issuing moderator.
- Timestamp.
- Duration changes.
- Reason changes.
- Evidence additions and removals.
- Other edits.
- Staff member responsible for each change.

Present the information chronologically.

This information must only be available to authorized staff.

All commands must use the same backend and database as LoungeBot.

Do not create a separate moderation database.

### B. Modlogs

Create a **Modlogs** page.

Show recently added moderation records.

Each entry should display:

- Discord username.
- Discord user ID.
- Action type.
- Reason preview.
- Issuing moderator.
- Date.
- Modlog ID.

Provide search functionality.

Search must support:
- Discord username.
- Discord user ID.
- Modlog ID.

When a user is selected, show their entire moderation history.

When a particular modlog is clicked, open:

`staff.devlounge.cc/modlogs/<modlog-id>`

This page must use the same modlog ID as:

`devlounge.cc/modlogs/<modlog-id>`

However, the staff version must display additional internal information.

Staff modlog pages must show:

- Full moderation information.
- Who issued the record.
- Internal moderation timeline.
- Original and updated reasons.
- Duration modifications.
- Evidence changes.
- Internal notes.
- Staff responsible for changes.
- Complete timestamps.

The public modlog and staff modlog must share the same underlying record.

The staff version must enforce staff authorization server-side.

### C. Appeals

Create an Appeals page.

It should contain three separate sections:

- Ban Appeals
- Mute Appeals
- Warning Appeals

The appeal system at `appeals.devlounge.cc` has not been implemented yet.

For now, display the following placeholder:

**Hmm... seems like you encountered a broken bridge.**

"If you're this, this means you probably clicked on something that isn't built yet. This page might be coming soon!"

Use a visually appealing empty-state design.

Do not create fake appeals or fake data.

### D. Assign Tasks

Visible to:

- Senior Moderator
- Head Moderator

Use the task assignment system described earlier.

Authorized users can assign tasks to moderators belonging to their department.

---

# 6. EVENT TEAM DEPARTMENT

Access roles:

- Trial Event Team
- Event Team
- Senior Event Team
- Head Event Team

Use the existing Discord role configuration.

Create the following sidebar category:

## Event Team

### A. Event Calendar

Create an interactive monthly calendar.

The calendar must show:

- Upcoming events.
- Events assigned to the current user.
- Event opening dates.
- Event conclusion dates.
- Event status.

Display event information directly on calendar dates.

Use different visual indicators for different event statuses.

Allow users to:
- Navigate between months.
- Click an event to view details.
- See their assigned responsibilities.
- See the opening and closing dates.

Senior and Head Event Team members should have management visibility over the department's calendar.

### B. Events

Create an Events management page.

Display events in three categories:

1. Denied
2. Approved
3. Under Execution

Each event should have:

- Event name.
- Description.
- Event organizer.
- Assigned staff.
- Proposed date.
- Opening date.
- Conclusion date.
- Original idea thread.
- Current status.

## Creating an event

When a staff member wants to propose an event:

Do not create an event directly.

Instead, display a form requesting:

- Event name.
- Event description.
- Proposed dates.
- Event Idea Discord thread URL.
- Optional additional context.

The user must first create a thread inside the official Discord **Event Ideas** channel.

They then paste the thread link into the form.

Validate that a thread URL has been provided.

The submission should be sent for approval.

Do not automatically approve events.

## Event approval

Senior and Head Event Team members should be able to approve or deny submitted event ideas through the Approval page.

When approved:

- Change the event status to Approved.
- Make it eligible for calendar scheduling.
- Allow the responsible senior/head staff to assign execution details.

When execution begins:

- Change status to Under Execution.
- Add the event to the relevant calendar.
- Display its opening and conclusion dates.

When the event concludes:

- Remove it from the active Events list.
- Move its record to the Logs section.

Never permanently delete completed or denied event records.

### C. QOTDs

Create a QOTD management system.

QOTD means Question of the Day.

Staff should be able to:

- Create QOTDs.
- Edit their own drafts.
- Submit QOTDs for approval.
- View approval status.
- Schedule approved QOTDs.

Each QOTD should contain:

- Question.
- Author.
- Submission date.
- Approval status.
- Approving staff member.
- Scheduled date and time.
- Completion status.

## QOTD workflow

Implement this exact workflow:

**Stage 1 — Draft**

The author creates a QOTD.

**Stage 2 — Submitted**

The author submits it for approval.

**Stage 3 — Awaiting approval**

Senior and Head Event Team members review it.

They can approve or deny it.

**Stage 4 — Approved**

Once approved:

- It appears in the QOTD dashboard.
- It receives an Approved tag.
- Display a waiting/schedule-pending indicator.
- Automatically create a task for the original author.

The task should say that the approved QOTD needs to be scheduled.

**Stage 5 — Scheduled**

Once scheduled:

- Change its status to Scheduled.
- Record its scheduled date and time.
- Prevent duplicate scheduling.

**Stage 6 — Completed**

After the scheduled QOTD has been published:

- Mark it completed.
- Remove it from the active QOTD list.
- Preserve its record in historical logs.

Do not permanently delete QOTDs.

Use a proper status system so no submission gets lost.

### D. Winner Log

Create a Winner Log page.

This is used to record winners of DevLounge events and their prizes.

An event usually has 3–5 winners.

Maximum: 5 winners per event.

For each winner, collect:

1. Discord User ID.
2. Payment Information.
3. Payment Amount.
4. Payment Type.

Payment type must have exactly three choices:

- Robux
- Cash
- Gifts (Nitro, etc.)

Payment amount should support an appropriate value for the selected payment type.

Payment information is a text field.

Examples:
- Roblox username.
- Bitcoin account information.
- Other relevant payment details.

Do not assume all prizes use the same payment method.

## Winner submission

When submitting winners:

- Associate the winners with a specific event.
- Validate Discord user IDs.
- Enforce the five-winner maximum.
- Save each winner separately.
- Set initial payment status to Unpaid.

Display the winner records in a table.

Columns:

- Winner.
- Discord ID.
- Event.
- Prize type.
- Prize amount.
- Payment status.

## Administrator permissions

Administrators must also be able to access Winner Log.

Administrators have permission to:

- View all winner records.
- View payment information.
- Mark an unpaid prize as Paid.

Add a button:

**Mark as Paid**

When clicked:

1. Ask for confirmation.
2. Update the payment status to Paid.
3. Record which administrator marked it paid.
4. Record the timestamp.
5. Add an audit entry.
6. Move the record below unpaid records.

Sort the list with Unpaid records first and Paid records afterward.

Do not allow ordinary Event Team members to mark prizes as paid.

Do not allow an administrator to silently overwrite payment history.

### E. Blog

Create a blog publishing interface.

Staff should be able to write blog posts using Markdown.

Support:

- Headings.
- Bold.
- Italic.
- Lists.
- Links.
- Images.
- Blockquotes.
- Code blocks.

Provide a Markdown editor with a live preview.

Each blog post must contain:

- Title.
- Cover image.
- Article content.
- Author.
- Submission date.
- Approval status.
- Publication date.

## Blog workflow

1. Staff member creates a blog post.
2. They save it as a draft.
3. They submit it for approval.
4. Senior or Head Event Team reviews it.
5. The reviewer approves or denies it.
6. Approved posts become eligible for publication.
7. Once published, the post appears at `devlounge.cc/blogs`.

Public blog posts must display the author's name.

Do not publish posts before approval.

Preserve draft and approval history.

---

# 7. Senior & Head Event Team Pages

Senior and Head Event Team members receive additional sidebar pages.

### A. Assign Tasks

Use the same centralized task assignment system.

They can assign tasks to members of the Event Team department.

### B. Approval

Create a centralized approval interface.

This page must contain three sections:

- Event Ideas
- QOTDs
- Blog Posts

For each pending submission, show:

- Submission title.
- Author.
- Submission date.
- Relevant details.
- Current status.

Authorized reviewers can:

**Approve**
- Update the record status.
- Record the reviewer.
- Record the approval timestamp.
- Trigger the relevant workflow.

**Deny**
- Request or enter a denial reason.
- Update the status.
- Record the reviewer.
- Record the denial timestamp.
- Notify the original author.

Do not allow users to approve their own submissions.

Do not silently delete denied submissions.

All decisions must be auditable.

---

# 8. Administrator Access

Administrators must be able to access every departmental section.

However, access to a section and permission to perform actions are different things.

Implement centralized permission checks.

Administrators should have:

- Access to all departmental pages.
- Access to all moderation records.
- Access to all event records.
- Access to all QOTDs.
- Access to all blog submissions.
- Access to Winner Log.
- Permission to mark prizes as paid.

Do not automatically grant every destructive action merely because a user can view a section.

Keep sensitive actions explicitly permission-controlled.

---

# 9. Role Configuration

All role IDs must be stored in centralized configuration files.

Continue using the existing role configuration system.

Create a clear permission mapping for:

## Moderator

- Trial Moderator
- Moderator
- Senior Moderator
- Head Moderator

## Event Team

- Trial Event Team
- Event Team
- Senior Event Team
- Head Event Team

## Global access

- Administrator
- Department Head
- Equity

Use the existing role hierarchy and access roles.

Important rules:

- A person may have multiple roles.
- A person may belong to multiple departments.
- Higher ranks receive the permissions of lower ranks within their department.
- Senior and Head members receive additional permissions.
- Administrators can access every section.
- Department-specific permissions must not accidentally leak into other departments.

Never determine permissions using usernames or frontend-provided role names.

Retrieve and verify Discord roles server-side.

---

# 10. Database Architecture

Use the existing Turso/libSQL database.

Extend the existing schema instead of creating an unrelated database.

Create proper tables and relationships for:

- staff_tasks
- task_assignments
- task_completions
- events
- event_submissions
- event_assignments
- event_logs
- qotds
- qotd_approvals
- blog_posts
- blog_approvals
- event_winners
- winner_payments
- staff_audit_logs
- staff_notifications

Reuse existing moderation tables.

Every relevant action should record:

- Actor.
- Action.
- Target record.
- Previous state where applicable.
- New state.
- Timestamp.

Use transactions where multiple records must be updated together.

Use proper indexes, foreign keys and migrations.

Do not delete historical records when moving items between active lists and logs.

Use status changes and archived views instead.

---

# 11. Notifications

Implement an internal notification system.

Notify staff when:

- A task is assigned.
- A task is due soon, if a deadline exists.
- A QOTD is approved.
- A QOTD is denied.
- A blog post is approved.
- A blog post is denied.
- An event idea is approved.
- An event idea is denied.
- An assigned event changes.
- A task is completed, where relevant.

Notifications should be visible through a notification icon in the dashboard.

Design the notification system so it can later integrate with LoungeBot for Discord DMs.

Avoid sending duplicate notifications.

---

# 12. Navigation & User Experience

The sidebar should work like Discord categories.

Example:

DEVLOUNGE STAFF

[Assigned Tasks]

MODERATOR
- Commands
- Modlogs
- Appeals
- Assign Tasks

EVENT TEAM
- Event Calendar
- Events
- QOTDs
- Winner Log
- Blog
- Assign Tasks
- Approval

Only show the pages the user is authorized to access.

For example:

A Trial Moderator sees:
- Commands
- Modlogs
- Appeals

A Senior Moderator sees:
- Commands
- Modlogs
- Appeals
- Assign Tasks

A Trial Event Team member sees:
- Event Calendar
- Events
- QOTDs
- Winner Log
- Blog

A Senior Event Team member additionally sees:
- Assign Tasks
- Approval

An Administrator sees all categories and pages, subject to explicit action permissions.

Make the sidebar expandable and collapsible.

Use active navigation indicators.

Preserve the selected page when navigating where practical.

---

# 13. Visual Quality Requirements

This is a major internal platform, so pay particular attention to UI quality.

Use:
- Excellent typography.
- Consistent spacing.
- Clear hierarchy.
- Beautiful tables.
- Well-designed modal windows.
- Useful empty states.
- Loading skeletons.
- Clear confirmation dialogs.
- Toast notifications.
- Responsive layouts.
- Smooth page transitions.

Avoid:
- Excessive rounded cards.
- Overly bright gradients.
- Unnecessary animations.
- Generic dashboard templates.
- Cluttered interfaces.
- Huge empty spaces.

Each departmental page should feel like part of the same product.

Use the DevLounge design language consistently.

---

# 14. Security & Permissions

This portal contains sensitive internal information.

Implement:

- Server-side authorization on every protected endpoint.
- Discord guild membership verification.
- Current role verification.
- Department-specific permissions.
- CSRF protection.
- Secure session handling.
- Input validation.
- SQL injection protection.
- Rate limiting.
- Audit logging.
- Protection against unauthorized record modification.

Never trust frontend role checks.

Never expose internal moderation timelines to unauthorized users.

Never expose winner payment information to unauthorized staff.

Never allow staff to approve their own submissions.

Never allow ordinary staff to edit tasks assigned by senior staff.

---

# 15. Implementation Strategy

Before making changes:

1. Inspect the existing staff portal.
2. Inspect the current Discord OAuth implementation.
3. Inspect the existing Discord role configuration.
4. Inspect the existing Turso schema.
5. Inspect LoungeBot integration.
6. Identify existing components that can be reused.
7. Create a clear implementation plan.

Then implement the actual dashboard.

Do not just produce mockups or static HTML.

Do not use fake records to simulate functionality.

Do not create buttons that do nothing.

Do not replace existing authentication or moderation functionality.

Build incrementally and test each department.

If an external integration is not configured yet, build the backend interface and clearly indicate what configuration is required instead of pretending the integration works.

## Final objective

DevLounge Staff Portal should become the central operating environment for the organization.

Moderators should manage moderation.

Event Team should organize events and community activities.

Senior staff should assign tasks and approve submissions.

Administrators should have organizational oversight.

Every department should work independently while sharing the same authentication, database, notification and audit infrastructure.

**Build an actual staff operating system, not just a collection of dashboard pages.**

---

# Part 2: Addition, Universal Documents section

> **Update (27 December 2026):** Documents are now written in the staff portal itself, not on `manage.devlounge.cc`. See the README.

Add a **Documents** page to the sidebar for every authenticated staff member, regardless of department or rank. Place it directly under **Assigned Tasks** and above the departmental categories:

```
DEVLOUNGE STAFF
  Assigned Tasks
  Documents
MODERATOR
  Commands, Modlogs, Appeals, Assign Tasks (authorized ranks only)
EVENT TEAM
  Event Calendar, Events, QOTDs, Winner Log, Blog,
  Assign Tasks (authorized ranks only), Approval (authorized ranks only)
```

**For now Documents is a placeholder.** Show a polished empty state in DevLounge branding:

> **Coming Soon**
> This space is being prepared. Staff documents, guidelines and internal resources will be available here soon.

**Future architecture.** Documents will be managed at `manage.devlounge.cc`, where authorized administrators will:
- create and edit documents, formatted with Markdown;
- publish and update them;
- organize them into categories;
- control document visibility and access permissions.

The staff portal will only *display* documents published by the management system.

**Important**
- Do not implement document editing yet.
- Do not create fake documents.
- Do not build a separate document management system inside `staff.devlounge.cc`.
- Keep Documents accessible to all authenticated staff.
- Prepare the architecture for future integration with `manage.devlounge.cc`.

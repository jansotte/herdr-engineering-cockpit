// The sidebar's TASKS view: task records from `cockpit task list` (~/.cockpit/tasks), shown with the
// task's own state (yours to set) apart from its agents' execution state. Actions go through the
// same `cockpit` command lead agents use: status, gate approve/reject, handover, lock recovery.

import { div, svg } from "gpui-kit";
import * as base from "gpui-base";
const { v_flex, h_flex } = base;
import * as herdr from "herdr";
const { notify, checking, shared, setShared } = herdr;
import { I, stop, showAgent } from "./lib.js";
import { isClosed } from "./core/tasklist.js";
import { cockpit } from "./launch.js";
import { openMenu } from "./ctxmenu.js";

const STATES = ["todo", "in-progress", "review", "done"];
const LABEL = { todo: "To do", "in-progress": "In progress", review: "In review", done: "Done", cancelled: "Cancelled" };
const PROVIDER = { claude: "Claude", codex: "Codex" };

export const taskView = {
  // Polls while the view is shown (and rarely otherwise, for the tab's count).
  startTasks(cx) {
    if (checking()) return;
    this.cliTasks = this.cliTasks ?? null;
    const load = (cx) => cx.spawn(async (cx) => {
      if (this.loadingTasks) return;
      this.loadingTasks = true;
      try { this.cliTasks = await cockpit(["task", "list"], 60000); this.taskError = null; this.publishDirs(); } catch (e) { this.taskError = String(e.message ?? e); }
      finally { this.loadingTasks = false; cx.notify(); }
    });
    this.reloadTasks = load;
    load(cx);
    cx.timer.every(8000, (cx) => { if (this.mode === "tasks" || Date.now() - (this.tasksAt ?? 0) > 60000) { this.tasksAt = Date.now(); load(cx); } });
  },

  // Where each open task's agents worked, ended ones too: their repositories stay part of the work.
  publishDirs() {
    const out = Object.fromEntries(this.cliTasks.filter((x) => x.active && x.repos.length > 1).map((x) => [x.id, x.repos.map((r) => r.cwd)]));
    if (JSON.stringify(out) !== JSON.stringify(shared("cockpit.taskDirs") ?? {})) setShared("cockpit.taskDirs", out);
  },

  act(cx, args, done, timeout = 60000) {
    cx.spawn(async (cx) => {
      try { const r = await cockpit(args, timeout); if (done) done(r); } catch (e) { notify({ title: "Cockpit", body: String(e.message ?? e).slice(0, 300), level: "error", timeout: 10000 }); }
      this.reloadTasks?.(cx);
    });
  },

  taskList(t, order) {
    const byAddr = new Map(order.map((n) => [n.address, n]));
    // Finished tasks (done, cancelled, or every agent has ended) fold away at the bottom.
    const list = (this.cliTasks ?? []).filter((x) => x.active), finished = (this.cliTasks ?? []).filter((x) => !x.active);
    const rowOf = (x) => {
      const n = (st) => x.agents.filter((a) => a.status === st).length;
      const live = x.agents.filter((a) => a.live);
      const exec = [n("working") && `${n("working")} working`, (n("blocked") + n("error")) && `${n("blocked") + n("error")} need you`, live.length - n("working") - n("blocked") - n("error") > 0 && `${live.length - n("working") - n("blocked") - n("error")} idle`, n("ended") && `${n("ended")} ended`].filter(Boolean).join(" · ");
      const quiet = !isClosed(x.status) && x.status !== "todo" && x.agents.length > 0 && !n("working") && !n("blocked") && !n("error");
      const next = STATES[(STATES.indexOf(x.status) + 1) % STATES.length];
      const color = x.status === "done" ? t.done : x.status === "review" ? t.accent : x.status === "in-progress" ? t.working : t.dim;
      const awaiting = (x.gates ?? []).filter((g) => g.state === "awaiting");
      const writer = x.writer ? x.agents.find((a) => a.address === x.writer.address) : null;
      const lead = live.find((a) => a.role === "lead") ?? live[0];
      const other = writer?.live ? (writer.provider === "claude" ? "codex" : "claude") : null;
      const armed = this.armed === `${x.id}:${other}`;
      const btn = (id, label, color2, tip, onClick) => div().id(id).flex_none().px(5).h(18).rounded(4).flex().items_center().text_size(10.5).cursor_pointer()
        .border_1().border_color(color2 + "66").text_color(color2).hover((s) => s.bg(color2 + "1a")).tooltip(tip).on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }).child(label);
      return v_flex().id(`task-${x.id}`).flex_none().px(8).py(5).gap(2).rounded(6).hover((s) => s.bg(t.hover)).cursor_pointer()
        .when(x.status === "done" || x.status === "cancelled", (el) => el.opacity(0.6))
        .when(awaiting.length > 0, (el) => el.bg(t.blocked + "14"))
        .on_click(() => { const a = lead && byAddr.get(lead.address); if (a) showAgent(a); })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu({ kind: "task", id: x.id, title: x.title, status: x.status, dir: x.dir, lead: lead?.address ?? null, lock: x.lock?.state === "stale" ? x.lock.path : null }); })
        .child(h_flex().gap(6).items_center()
          .child(div().id(`task-st-${x.id}`).flex_none().px(5).h(17).rounded(4).flex().items_center().text_size(10.5).border_1().border_color(color + "66").text_color(color)
            .tooltip(`Task state (yours to set). Click: ${LABEL[next]}`).on_mouse_down("left", stop)
            .on_click((_e, cx) => { cx.stop_propagation(); this.act(cx, ["task", "status", x.id, next]); }).child(LABEL[x.status] ?? x.status))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).tooltip(`${x.title}\n${x.dir}`).child(x.title)))
        .child(div().truncate().text_size(11).text_color(t.dim).child([x.repos.length ? x.repos.map((r) => r.name).join(" + ") : null, x.repos.length < 2 && x.branch && `${x.branch}${x.worktree ? " (worktree)" : ""}`, x.workflow && `${x.workflow.name} · ${x.workflow.profile}`].filter(Boolean).join(" · ")))
        .child(h_flex().gap(5).items_center().child(div().flex_1().min_w(0).truncate().text_size(11).text_color(quiet ? t.blocked : t.muted)
          .child(`Agents: ${exec || "none"}${writer ? ` · writer ${writer.name} (${PROVIDER[writer.provider] ?? writer.provider})` : ""}${quiet ? " · all quiet" : ""}`))
          .when(quiet, (el) => el.child(btn(`dn-${x.id}`, "Done", t.done, "Finished: take it off this list (its record stays under Finished)", (cx) => this.act(cx, ["task", "status", x.id, "done"])))))
        .children(awaiting.map((g) => h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.blocked).tooltip(g.enforced ? "Enforced: cockpit run refuses this phase's workers until approved" : "Instruction-based: the lead was asked to wait").child(`Awaiting approval: ${g.name}${g.enforced ? "" : " (instruction)"}`))
          .child(btn(`ga-${x.id}-${g.id}`, "Approve", t.done, "Approve this gate", (cx) => this.act(cx, ["task", "gate", x.id, g.id, "approve"])))
          .child(btn(`gr-${x.id}-${g.id}`, "Reject", t.ansi1, "Reject this gate", (cx) => this.act(cx, ["task", "gate", x.id, g.id, "reject"])))))
        .when(x.lock?.state === "stale", (el) => el.child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.ansi1).child(`Stale write lock: ${x.lock.why}`))
          .child(btn(`lr-${x.id}`, "Recover", t.ansi1, "Release it (only works if herdr-core confirms the holder ended)", (cx) => this.act(cx, ["lock", "recover", x.lock.path])))))
        .when(Boolean(other) && x.status !== "done", (el) => el.child(h_flex().gap(5).items_center()
          .child(div().flex_1())
          .child(btn(`ho-${x.id}`, armed ? `Confirm: end ${writer.name}, hand over` : `Hand over to ${PROVIDER[other]}`, armed ? t.blocked : t.muted,
            `Ask ${writer.name} to write its notes into TASK.md, end it, check the worktree is quiet, then start ${PROVIDER[other]} on the same task and worktree`,
            (cx) => {
              if (!armed) { this.armed = `${x.id}:${other}`; cx.notify(); cx.timer.after(5000, (cx) => { if (this.armed === `${x.id}:${other}`) { this.armed = null; cx.notify(); } }); return; }
              this.armed = null;
              notify({ title: "Handover started", body: `${writer.name} → ${PROVIDER[other]}: waiting for its notes`, level: "info", timeout: 4000 });
              this.act(cx, ["handover", x.id, "--to", other], (r) => notify({ title: "Handover done", body: `${r.to.name} (${r.to.address}) continues on ${PROVIDER[other]}`, level: "success", timeout: 6000, action: { name: "terminal.peek", args: { terminal: r.to.address } } }), 900000);
            }))));
    };
    const closedRow = (x) => h_flex().id(`task-${x.id}`).flex_none().h(26).px(8).gap(6).items_center().rounded(6).hover((s) => s.bg(t.hover))
      .tooltip(`${x.title}\n${x.repos.map((r) => r.name).join(" + ")}\n${isClosed(x.status) ? LABEL[x.status] : "Every agent of this task has ended"}. Right-click for its notes and state.`)
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu({ kind: "task", id: x.id, title: x.title, status: x.status, dir: x.dir, lead: null, lock: x.lock?.state === "stale" ? x.lock.path : null }); })
      .child(div().w(54).flex_none().text_size(10.5).text_color(x.status === "done" ? t.done : t.dim).child(isClosed(x.status) ? LABEL[x.status] : "Ended"))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(x.title));
    return v_flex().id("task-list").flex_1().min_h(0).px(6).pb(8).gap(2).overflow_y_scrollbar()
      .when(Boolean(this.taskError), (el) => el.child(div().px(10).py(4).text_size(11).text_color(t.ansi1).child(this.taskError)))
      .children(list.map(rowOf))
      .when(this.cliTasks !== null && !list.length && finished.length > 0, (el) => el.child(div().px(10).py(6).text_size(12).text_color(t.dim).child("No open tasks.")))
      .when(finished.length > 0, (el) => el.child(h_flex().id("tasks-finished").flex_none().h(26).mt(6).px(8).gap(6).items_center().text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .tooltip("Done, cancelled, or every agent has ended. Their records are kept.")
        .on_click((_e, cx) => { this.showFinished = !this.showFinished; cx.notify(); })
        .child(svg(I(this.showFinished ? "chevron-down" : "chevron-right")).size(10).flex_none())
        .child(div().flex_1().font_medium().child("FINISHED")).child(String(finished.length)))
        .when(Boolean(this.showFinished), (e) => e.children(finished.map(closedRow))))
      .when(this.cliTasks !== null && !list.length && !finished.length, (el) => el.child(div().px(10).py(6).text_size(12).text_color(t.dim)
        .child("Tasks are created when you start agents (Ctrl+Shift+S) or workflows (Ctrl+Shift+Q). Their state is yours to set: an idle agent isn't a finished task.")))
      .when(this.cliTasks === null, (el) => el.child(div().px(10).py(6).text_size(12).text_color(t.dim).child("Loading tasks…")));
  },
};

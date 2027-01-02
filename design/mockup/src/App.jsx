import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import { Select } from "@base-ui/react/select";
import { Tooltip } from "@base-ui/react/tooltip";
import { useState } from "react";
import { ICONS, PROJECTS, PROVIDERS, SIDEBAR_THREAD_GROUPS } from "./defs.jsx";

/* ---------------- bits ---------------- */

function Tip({ I, label, children, side = "top" }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={<span style={{ display: "inline-flex" }}>{children}</span>} />
      <Tooltip.Portal>
        <Tooltip.Positioner side={side} sideOffset={6}>
          <Tooltip.Popup className="tooltip-pop">{label}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function Glyph({ kind }) {
  if (kind === "spin") return <span className="spin" aria-hidden />;
  if (kind === "diamond") return <span className="g-diamond" aria-hidden />;
  if (kind === "input") return <span className="g-input" aria-hidden />;
  if (kind === "fail") return <span className="g-fail" aria-hidden />;
  if (kind === "wait") return <span className="g-wait" aria-hidden />;
  if (kind === "draft") return <span className="g-draft" aria-hidden />;
  return <span className="g-dot" aria-hidden />;
}

function ProjectMono({ projectId, size = 16 }) {
  const p = PROJECTS.find((x) => x.id === projectId) ?? PROJECTS[0];
  return (
    <span className="mono-av" style={{ background: p.color, width: size, height: size, fontSize: size * 0.55 }} aria-hidden>
      {p.mono}
    </span>
  );
}

function DiffBar({ add = 0, del = 0 }) {
  const total = add + del;
  if (!total) return null;
  const aW = Math.max(2, Math.round((add / total) * 22));
  const dW = Math.max(del ? 2 : 0, Math.round((del / total) * 22));
  return (
    <span className="diffbar" aria-hidden>
      <i className="a" style={{ width: aW, height: 5 }} />
      {del > 0 && <i className="d" style={{ width: dW, height: 5 }} />}
    </span>
  );
}

function RowMenu({ I, label }) {
  return (
    <Menu.Root>
      <Menu.Trigger render={<button aria-label={`Actions for ${label}`} style={{ display: "grid", placeItems: "center", width: 24, height: 24, borderRadius: 6 }}><I.dots size={15} /></button>} />
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="end" sideOffset={4}>
          <Menu.Popup className="popup">
            {[
              ["pin", "Pin thread"], ["clock", "Snooze"], ["check", "Settle thread"],
              ["pencil", "Rename"], ["copy", "Copy thread reference"], ["archive", "Archive"],
            ].map(([ic, text], i) => {
              const Ic = I[ic];
              return (
                <Menu.Item key={text} className="menu-item">
                  {Ic ? <Ic size={15} /> : null}
                  <span style={i === 5 ? { color: "var(--red)" } : undefined}>{text}</span>
                </Menu.Item>
              );
            })}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/* ---------------- sidebar ---------------- */

function ThreadRow({ I, row, active, selected, onToggleSelect }) {
  const tinted = row.status === "approval" || row.status === "input" || row.status === "failed";
  const pid = row.project === "keldra" ? "keldra" : row.project === "finance-bot" ? "finance" : row.project === "assessment 1" ? "assay" : "elly";
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        render={
          <div
            role="button"
            tabIndex={0}
            draggable
            onDragStart={(e) => e.currentTarget.classList.add("dragging")}
            onDragEnd={(e) => e.currentTarget.classList.remove("dragging")}
            onClick={(e) => { if (e.metaKey || e.ctrlKey) { e.preventDefault(); onToggleSelect?.(row.title); } }}
            className={`thread-row ${tinted ? "tint" : ""} ${active ? "active" : ""} ${selected ? "selected" : ""} ${row.actions ? "show-actions" : ""}`}
          >
          {/* row content continues below */}
          <div style={{ display: "contents" }}>
      <span style={{ display: "flex", alignItems: "center", gap: 7, height: 20 }}>
        <span className="glyph"><Glyph kind={row.glyph} /></span>
        <span className="tr-title">{row.title}</span>
        <span className="tr-time num">{row.time}</span>
      </span>
      <span className="tr-line2">
        <ProjectMono projectId={row.project === "keldra" ? "keldra" : row.project === "finance-bot" ? "finance" : row.project === "assessment 1" ? "assay" : "elly"} size={15} />
        <span>{row.project} · {row.label}</span>
        <span className="sp" />
        {row.review && <span className="review-btn">Review</span>}
        {(row.add || row.del) && (
          <span className="num" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
            {row.add ? <span className="diff-add">+{row.add}</span> : null}
            {row.del ? <span className="diff-del">−{row.del}</span> : null}
          </span>
        )}
      </span>
      <span className="quick" aria-hidden={false}>
        <Tip I={I} label="Pin"><button aria-label="Pin"><I.pin size={13} /></button></Tip>
        <Tip I={I} label="Snooze"><button aria-label="Snooze"><I.clock size={13} /></button></Tip>
        <Tip I={I} label="Settle"><button aria-label="Settle"><I.check size={13} /></button></Tip>
        <RowMenu I={I} label={row.title} />
      </span>
      <span className="sr-only" style={{ position: "absolute", left: -9999 }}>{row.label}</span>
          </div>
          </div>
        }
      />
      <Tooltip.Portal>
        <Tooltip.Positioner side="right" align="start" sideOffset={12}>
          <Tooltip.Popup className="tooltip-pop hover-pop">
            <div style={{ fontWeight: 650, marginBottom: 8 }}>{row.title}</div>
            <dl className="kv">
              <dt>Project</dt><dd>{row.project}</dd>
              <dt>Status</dt><dd>{row.label}</dd>
              <dt>Branch</dt><dd className="mono">feat/invoice-ledger</dd>
              <dt>Model</dt><dd>Claude · Opus 4.5</dd>
            </dl>
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function Sidebar({ I, dir, onToggleRail }) {
  const [view, setView] = useState("status");
  const [selected, setSelected] = useState(() => new Set());
  const [relOpen, setRelOpen] = useState(false);
  const toggleSelect = (title) => setSelected((s) => { const n = new Set(s); n.has(title) ? n.delete(title) : n.add(title); return n; });
  const navW = dir === "A" ? "duotone" : undefined;
  const nav = [
    ["home", "Home", true], ["pr", "PRs"], ["clock", "Sched."],
    ["chart", "Usage"], ["design", "Design"], ["folder", "Projects"],
  ];
  return (
    <aside className="sidebar" aria-label="Threads">
      <div className="side-head">
        <span className="wordmark hide-rail">DAK</span>
        <span className="env-pill hide-rail">This Mac</span>
        <span className="sp hide-rail" />
        <button className="icon-btn rail-only" aria-label="Needs you: 3 threads" title="Needs you: 3"><I.clock size={16} /><span className="badge-count">3</span></button>
        <Tip I={I} label="Toggle dark (mock)"><button className="icon-btn" aria-label="Theme"><I.sun size={15} /></button></Tip>
        <Tip I={I} label="Collapse sidebar"><button className="icon-btn" aria-label="Collapse" onClick={onToggleRail}><I.dock size={15} /></button></Tip>
      </div>
      <label className="search">
        <I.search size={14} />
        <input placeholder="Search threads…" aria-label="Search threads" />
        <kbd className="kbd">Ctrl K</kbd>
      </label>
      <button className="btn-new"><I.plus size={15} /><span className="hide-rail">New thread</span></button>
      <nav className="nav-grid" aria-label="Main">
        {nav.map(([ic, label, active]) => {
          const Ic = I[ic];
          return (
            <button key={label} className={`nav-item col ${active ? "active" : ""}`}>
              <Ic size={17} weight={navW} />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
      <div className="view-switch" role="tablist" aria-label="Sidebar view">
        {[["status", "Status"], ["project", "Project"], ["manual", "Manual"]].map(([v, label]) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? "on" : ""} onClick={() => setView(v)}>{label}</button>
        ))}
      </div>
      <div className="thread-list">
        {view === "status" && SIDEBAR_THREAD_GROUPS.map((g) => (
          <div key={g.section}>
            <div className={`sect-head ${g.needs ? "needs" : ""}`}>{g.section}{g.count ? <span className="count num">{g.count}</span> : null}</div>
            {g.rows.map((r) => <ThreadRow key={r.title} I={I} row={r} selected={selected.has(r.title)} onToggleSelect={toggleSelect} />)}
            {g.section === "DONE" && <p className="muted" style={{ padding: "2px 10px", fontSize: 12 }}>24 settled · collapsed</p>}
            {g.section === "LATER" && (
              <div className="thread-row" style={{ cursor: "default" }}>
                <span style={{ display: "flex", alignItems: "center", gap: 7, height: 20 }}>
                  <span className="glyph"><Glyph kind="wait" /></span><span className="tr-title">Renew vendor contracts</span><span className="tr-time num">Fri</span>
                </span>
                <span className="tr-line2"><ProjectMono projectId="finance" size={15} />finance-bot · Wakes Fri 09:00</span>
              </div>
            )}
          </div>
        ))}
        {view === "project" && PROJECTS.map((p) => (
          <div key={p.id}>
            <div className="sect-head" style={{ textTransform: "none", letterSpacing: 0, fontFamily: "inherit", fontSize: 13, color: "var(--text)" }}>
              <I.chevD size={13} /><ProjectMono projectId={p.id} />{p.name}
              <span className="count num">{SIDEBAR_THREAD_GROUPS.flatMap((g) => g.rows).filter((r) => r.project === p.name).length || "·"}</span>
              <span style={{ flex: 1 }} />
              <Tip I={I} label={`New thread in ${p.name}`}><button className="icon-btn" style={{ width: 24, height: 24 }} aria-label={`New thread in ${p.name}`}><I.plus size={14} /></button></Tip>
            </div>
            {SIDEBAR_THREAD_GROUPS.flatMap((g) => g.rows).filter((r) => r.project === p.name).map((r) => <ThreadRow key={r.title} I={I} row={r} selected={selected.has(r.title)} onToggleSelect={toggleSelect} />)}
          </div>
        ))}
        {view === "manual" && (
          <div>
            <p className="muted" style={{ padding: "4px 10px 2px", fontSize: 12 }}>Your saved order. Drag to rearrange, pin, settle.</p>
            <div className="sect-head">PINNED</div>
            <ThreadRow I={I} row={{ glyph: "dot", title: "Weekly ops review", time: "Mon", project: "keldra", label: "keldra" }} selected={selected.has("Weekly ops review")} onToggleSelect={toggleSelect} />
            <div className="sect-head">ACTIVE</div>
            <ThreadRow I={I} row={{ glyph: "spin", title: "Refactor pricing engine", time: "2m", project: "keldra", label: "Working" }} active selected={selected.has("Refactor pricing engine")} onToggleSelect={toggleSelect} />
            <ThreadRow I={I} row={{ glyph: "dot", title: "Tighten onboarding emails", time: "1d", project: "ellyshouse-store", label: "ellyshouse-store" }} selected={selected.has("Tighten onboarding emails")} onToggleSelect={toggleSelect} />
            <div className="sect-head">SNOOZED</div>
            <div className="sect-head">SETTLED</div>
          </div>
        )}
      </div>
      {selected.size > 0 && (
        <div className="bulk-bar" role="toolbar" aria-label="Selected threads">
          <b className="num">{selected.size} selected</b>
          <button className="chip" onClick={() => setSelected(new Set())}><I.check size={12} />Settle</button>
          <button className="chip" onClick={() => setSelected(new Set())}><I.clock size={12} />Snooze</button>
          <button className="chip" onClick={() => setSelected(new Set())}><I.pin size={12} />Pin</button>
          <span style={{ flex: 1 }} />
          <button className="icon-btn" aria-label="Clear selection" onClick={() => setSelected(new Set())}><I.x size={14} /></button>
        </div>
      )}
      <div className="side-foot">
        <div className="foot-row">
          <button className="nav-item" style={{ flex: 1 }}><I.settings size={15} /><span className="hide-rail">Settings</span></button>
          <span className="conn-dot hide-rail" title="Connected to This Mac" />
          <button className="nav-item" style={{ flex: "none" }}><span className="mono-av" style={{ background: "var(--accent)", borderRadius: "50%" }}>A</span><span className="hide-rail">ayyesu</span><I.chevD size={13} /></button>
          <Menu.Root>
            <Menu.Trigger render={<button id="update-btn" aria-label="Updates and notices: DAK 0.20.4 available, Codex update, one undo" style={{ width: 30, height: 30, padding: 0, justifyContent: "center" }}><I.download size={15} /><span className="dot" style={{ background: "var(--accent)", position: "absolute", top: 4, right: 4 }} /></button>} />
            <Menu.Portal>
              <Menu.Positioner side="top" align="end" sideOffset={8}>
                <Menu.Popup className="popup" style={{ minWidth: 300 }}>
                  <div className="muted" style={{ padding: "6px 10px 4px", fontSize: 11, fontWeight: 650, letterSpacing: ".06em" }}>UPDATES &amp; NOTICES</div>
                  <Menu.Item className="menu-item" onClick={() => setRelOpen(true)}><I.download size={15} />DAK 0.20.4 available<span style={{ marginLeft: "auto", fontWeight: 700, color: "var(--accent)" }}>Update</span></Menu.Item>
                  <Menu.Item className="menu-item"><I.cpu size={15} />Codex provider update<span style={{ marginLeft: "auto", fontWeight: 700, color: "var(--accent)" }}>Settings</span></Menu.Item>
                  <Menu.Item className="menu-item"><I.undo size={15} />Thread settled<span style={{ marginLeft: "auto", fontWeight: 700, color: "var(--accent)" }}>Undo</span></Menu.Item>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        </div>
      </div>
      <Dialog.Root open={relOpen} onOpenChange={setRelOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="dialog-backdrop" />
          <Dialog.Popup className="dialog-popup">
            <Dialog.Title>DAK 0.20.4 is available</Dialog.Title>
            <p className="muted" style={{ margin: "0 0 12px" }}>Stable · 38 MB · downloaded on this device. Installing restarts the desktop app; threads keep running on the server.</p>
            <div style={{ display: "grid", gap: 7, fontSize: 13.5 }}>
              <div style={{ display: "flex", gap: 9 }}><I.check size={15} />Live Activities: goal progress in the Dynamic Island</div>
              <div style={{ display: "flex", gap: 9 }}><I.check size={15} />Sidebar: status grouping is now the default view</div>
              <div style={{ display: "flex", gap: 9 }}><I.check size={15} />Fix: thread titles no longer truncate behind the island</div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
              <Dialog.Close render={<button className="lbtn">Later</button>} />
              <Dialog.Close render={<button className="lbtn primary"><I.download size={14} />Install &amp; restart</button>} />
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </aside>
  );
}

/* ---------------- shared bits ---------------- */

function Chip({ I, label, value, green, icon: Ic }) {
  return (
    <button className="chip" style={green ? { color: "var(--green)", fontWeight: 650 } : undefined}>
      {Ic ? <Ic size={13} /> : null}
      <span className="lbl-t">{label} <b>{value}</b></span> <I.chevD size={12} />
    </button>
  );
}

function ContextRing({ I }) {
  return (
    <Tip I={I} label="Context 62% · 124k of 200k — click to compact">
      <button aria-label="Context 62 percent used" style={{ display: "grid", placeItems: "center", width: 28, height: 28 }}>
        <svg width="20" height="20" viewBox="0 0 22 22" role="img">
          <circle cx="11" cy="11" r="8" fill="none" stroke="var(--fill-strong)" strokeWidth="2.5" />
          <circle cx="11" cy="11" r="8" fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="50.3" strokeDashoffset="19" transform="rotate(-90 11 11)" />
        </svg>
      </button>
    </Tip>
  );
}

const MODEL_LABELS = { opus: "Claude · Opus 4.5", sonnet: "Claude · Sonnet 4.5", codex: "Codex · GPT-5.2" };
function ModelSelect({ I }) {
  return (
    <Select.Root defaultValue="opus" itemToStringLabel={(v) => MODEL_LABELS[v] ?? v}>
      <Select.Trigger className="select-trigger" aria-label="Model">
        <I.sparkles size={14} />
        <Select.Value className="sel-val" />
        <Select.Icon><I.chevD size={13} /></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner side="top" sideOffset={6}>
          <Select.Popup className="popup">
            <Select.List>
              {[["opus", "Claude · Opus 4.5", "Max plan"], ["sonnet", "Claude · Sonnet 4.5", "Max plan"], ["codex", "Codex · GPT-5.2", "API key"]].map(([v, t, s]) => (
                <Select.Item key={v} value={v} className="menu-item">
                  <Select.ItemText>{t}</Select.ItemText>
                  <span className="muted" style={{ marginLeft: "auto", fontSize: 12 }}>{s}</span>
                  <Select.ItemIndicator><I.check size={14} /></Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

/* ---------------- Home + Launcher ---------------- */

function HomeScreen({ I }) {
  const lists = [
    {
      title: "NEEDS YOU (3)", amber: true,
      rows: [
        ["diamond", "Fix invoice posting…", "keldra · Approval needed · 2m"],
        ["input", "Vendor questionnaire", "finance-bot · Input needed · 9m"],
        ["fail", "Migrate billing webhooks", "keldra · Failed · 26m"],
      ],
    },
    {
      title: "RUNNING (2)",
      rows: [
        ["spin", "Refactor pricing engine", "keldra · Working · 2m 14s"],
        ["wait", "Watch CI for release", "assessment 1 · Waiting · 18m"],
      ],
    },
    {
      title: "PICK UP WHERE YOU LEFT OFF",
      rows: [
        ["dot", "Add bank matching rules", "finance-bot · Finished · 1h"],
        ["draft", "Draft: quarterly report", "finance-bot · Draft · 5m"],
      ],
    },
  ];
  return (
    <section className="screen on">
      <div className="home-scroll">
        <div className="home-col">
          <h1 className="hero">What should we build?</h1>
          <div className="where-row">
            <Chip I={I} label="Project" value="keldra" />
            <Chip I={I} label="Run in" value="Worktree" />
            <Chip I={I} label="Branch" value="main" />
            <Chip I={I} label="Machine" value="This Mac" />
          </div>
          <div className="launcher-box">
            <textarea placeholder="Describe the task…  (@ files, / commands)" aria-label="Describe the task" />
            <div className="ltoolbar">
              <Tip I={I} label="Attach files"><button className="icon-btn" aria-label="Attach files"><I.attach size={16} /></button></Tip>
              <ModelSelect I={I} />
              <Chip I={I} label="Access" value="Supervised" />
              <Chip I={I} label="Mode" value="Build" />
              <span className="sp" />
              <Tip I={I} label="Dictate"><button className="icon-btn" aria-label="Dictate"><I.mic size={16} /></button></Tip>
              <button className="lbtn"><span className="kbd">Ctrl+Enter</span> Background</button>
              <button className="send" aria-label="Start thread"><I.arrowUp size={16} /></button>
            </div>
          </div>
          <div className="home-lists">
            {lists.map((l) => (
              <div className="list-card" key={l.title}>
                <h5 className={l.amber ? "amber" : ""}>{l.title}</h5>
                {l.rows.map(([g, t, s]) => (
                  <button className="mini-row" key={t}>
                    <span className="glyph" style={{ marginTop: 2 }}><Glyph kind={g} /></span>
                    <span><span className="t">{t}</span><span className="s">{s}</span></span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------------- Thread + Dock ---------------- */

function Island({ I, state }) {
  // Compact pill only. The current thread's own approval lives in the status
  // strip, so the island only announces other threads / system activities.
  const spin = <span className="spin" style={{ borderTopColor: "#93c5fd" }} />;
  switch (state) {
    case "resting":
      return <div className="island" style={{ height: 26, padding: "0 12px" }} aria-label="No live activities"><span className="ic"><span style={{ width: 7, height: 7, borderRadius: 50, background: "#ECEEF2", display: "block" }} /></span></div>;
    case "input":
      return <div className="island" role="status"><span className="ic" style={{ color: "#a5b4fc" }}><I.message size={15} /></span><span className="lbl">Input needed · Vendor questionnaire</span></div>;
    case "goal":
      return <div className="island" role="status"><span className="ic" style={{ color: "#38bdf8" }}><I.flag size={15} /></span><span className="lbl">Goal · Fix currency posting</span><span className="num">62%</span></div>;
    case "blocked":
      return <div className="island" role="status"><span className="ic" style={{ color: "#fbbf24" }}><I.alert size={15} /></span><span className="lbl">Goal blocked · waiting for you</span></div>;
    case "plan":
      return <div className="island" role="status"><span className="ic" style={{ color: "#a5b4fc" }}><I.list size={15} /></span><span className="lbl">Plan ready to review</span></div>;
    case "feedback":
      return <div className="island" role="status"><span className="ic">{spin}</span><span className="lbl">Uploading feedback…</span><span className="num">48%</span></div>;
    case "done":
      return <div className="island" role="status"><span className="ic" style={{ color: "#4ade80" }}><I.check size={15} /></span><span className="lbl">Done</span><span className="num">turn complete</span></div>;
    case "duo":
      return (
        <div className="island-duo">
          <div className="island" role="status"><span className="ic" style={{ color: "#38bdf8" }}><I.flag size={15} /></span><span className="lbl">Goal 62%</span></div>
          <div className="island" style={{ padding: "0 10px" }} role="status" aria-label="Second activity: approval needed"><span className="ic" style={{ color: "#f59e0b" }}><I.alert size={15} /></span></div>
        </div>
      );
    case "upd-avail":
      return <div className="island" role="status"><span className="ic"><I.download size={15} /></span><span className="lbl">DAK 0.20.4 available</span></div>;
    case "upd-down":
      return <div className="island" role="status"><span className="ic"><I.download size={15} /></span><span className="lbl">Downloading update…</span><span className="num">64%</span></div>;
    case "upd-ready":
      return <div className="island" role="status"><span className="ic" style={{ color: "#4ade80" }}><I.check size={15} /></span><span className="lbl">Ready to restart</span></div>;
    case "upd-fail":
      return <div className="island" role="status"><span className="ic" style={{ color: "#f87171" }}><I.alert size={15} /></span><span className="lbl">Couldn’t update</span><button style={{ color: "#93c5fd", fontWeight: 700 }}>Retry</button></div>;
    default: // "approval" — another thread's approval
      return (
        <div className="island" role="status" aria-label="Approval needed in Vendor questionnaire answers, finance-bot">
          <span className="ic" style={{ color: "#f59e0b" }}><I.alert size={15} /></span>
          <span className="lbl">Approval needed · Vendor questionnaire</span>
        </div>
      );
  }
}

function ThreadScreen({ I, longTitle }) {
  return (
    <section className="screen on">
      <div className="toast" role="status">
        <I.check size={15} style={{ color: "var(--green)" }} />
        <span>Thread settled</span>
        <button style={{ fontWeight: 700, color: "var(--accent)" }}>Undo</button>
        <button className="muted" aria-label="Dismiss">✕</button>
      </div>
      <header className="thead">
        <div className="thead-row">
          <span className="title-group">
            <span className="thead-title">{longTitle ? "Fix invoice posting to ledger when the invoice currency differs from the ledger currency" : "Fix invoice posting to ledger"}</span>
            <Tip I={I} label="Thread actions"><button className="icon-btn" aria-label="Thread actions"><I.dots size={16} /></button></Tip>
          </span>
          <div className="thead-actions">
            <button className="tool-btn num" title="Branch total: +337 −235"><I.branch size={15} />+337 −235</button>
            <Tip I={I} label="Terminal"><button className="tool-btn" aria-label="Terminal"><I.terminal size={16} /></button></Tip>
            <Tip I={I} label="Preview"><button className="tool-btn" aria-label="Preview"><I.eye size={16} /></button></Tip>
            <button className="tool-btn on"><I.dock size={16} />Dock</button>
          </div>
        </div>
        <div className="thead-sub">
          <button className="chip"><ProjectMono projectId="keldra" size={15} />keldra</button>
          <button className="chip"><I.branch size={12} /><span className="mono">feat/invoice-ledger</span></button>
          <button className="chip"><I.pr size={12} />PR #1287</button>
          <span className="num muted">Waiting for approval · 2m</span>
        </div>
      </header>
      <div className="scroll-area">
        <div className="col">
          <div className="turn">
            <div className="user-row"><div className="user-bubble">Posting fails when the invoice currency differs from the ledger currency. Track it down and fix it, with a regression test.</div></div>
          </div>
          <div className="turn">
            <button className="worked">
              <span className="check-ic"><I.check size={10} /></span>
              <span>Worked for 4m 20s · 12 steps</span>
              <I.chevR size={13} />
            </button>
            <div className="steps" aria-label="Tool steps">
              <div className="step"><span className="check-ic"><I.check size={10} /></span><I.search size={14} /><span>Search <span className="mono muted">currency</span> in src/billing</span><span className="dur">3.1s</span></div>
              <div className="step"><span className="check-ic"><I.check size={10} /></span><I.terminal size={14} /><span className="mono">pnpm test postInvoice</span><span className="dur">41s</span></div>
              <div className="step"><span className="check-ic"><I.check size={10} /></span><I.fileCode size={14} /><span>Edit <span className="mono muted">src/billing/postInvoice.ts</span></span><span className="dur">2 edits</span></div>
            </div>
            <div className="agent-text">
              <p>Found it: <span className="code-inline">postInvoice</span> reads the ledger currency from the invoice header, but imported invoices store it on the line items. The fix prefers the header and falls back to the first line, matching the export path.</p>
            </div>
            <div className="files-card">
              <div className="files-head">
                <I.fileCode size={15} /> Edited 3 files
                <span className="num"><span className="diff-add">+58</span> <span className="diff-del">−12</span></span>
                <span className="sp" />
                <button className="chip">Review</button>
              </div>
              {[
                ["src/billing/postInvoice.ts", 41, 9], ["src/billing/postInvoice.test.ts", 17, 0], ["src/ledger/currency.ts", 0, 3],
              ].map(([p, a, d]) => (
                <button className="file-row" key={p}>
                  <I.fileCode size={15} />
                  <span className="path">{p}</span>
                  <DiffBar add={a} del={d} />
                  <span className="num">{a ? <span className="diff-add">+{a}</span> : ""} {d ? <span className="diff-del">−{d}</span> : ""}</span>
                </button>
              ))}
            </div>
            <div className="code-card">
              <div className="code-head"><I.fileCode size={14} /><span>postInvoice.ts</span><span style={{ flex: 1 }} /><span className="muted">TypeScript</span></div>
              <div className="cl"><span className="tok-k">const</span> currency = invoice.currency</div>
              <div className="cl del">  ?? ledger.currency; <span className="tok-c">// ledger default — wrong for imports</span></div>
              <div className="cl add">  ?? invoice.lines[0]?.currency</div>
              <div className="cl add">  ?? ledger.currency;</div>
              <div className="cl"><span className="tok-f">post</span>(invoice, currency);</div>
            </div>
            <div className="agent-text"><p>Tests pass, including the new multi-currency case. One thing needs your call:</p></div>
          </div>
        </div>
      </div>
      <div className="dock-bottom">
        <div className="composer-wrap">
          <button id="scroll-end" title="Scroll to end" aria-label="Scroll to end"><I.chevD size={15} /></button>
          <div className="status-strip needs rounded">
            <span style={{ color: "var(--amber)", display: "grid", placeItems: "center" }}><I.alert size={16} /></span>
            <span><b>Approval needed</b> <span className="muted">— run</span> <span className="mono">pnpm migrate:ledger</span><span className="muted">?</span></span>
            <span className="sp" />
            <button className="deny-btn">Deny</button>
            <button className="approve-btn">Approve</button>
          </div>
          <div className="composer">
            <textarea placeholder="Reply…" aria-label="Message" />
            <div className="toolbar">
              <Tip I={I} label="Attach files"><button className="icon-btn" aria-label="Attach files"><I.attach size={16} /></button></Tip>
              <Chip I={I} label="Access" value="Supervised" icon={I.shield} />
              <span className="sp" />
              <ContextRing I={I} />
              <ModelSelect I={I} />
              <Chip I={I} label="Effort" value="High" icon={I.gauge} />
              <Tip I={I} label="Dictate"><button className="icon-btn" aria-label="Dictate"><I.mic size={16} /></button></Tip>
              <button className="send" aria-label="Send"><I.arrowUp size={16} /></button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Dock({ I, dir }) {
  const dw = dir === "A" ? "duotone" : undefined;
  const SecHead = ({ ic, children }) => {
    const Ic = I[ic];
    return <div className="dock-sec-head"><Ic size={16} weight={dw} /><h4>{children}</h4></div>;
  };
  return (
    <aside className="dock open" aria-label="Dock">
      <div className="dock-tabs">
        {[["Overview", true], ["Changes"], ["Terminal"], ["Preview"], ["Files"]].map(([t, on]) => (
          <button key={t} className={`dock-tab ${on ? "on" : ""}`}>{t}</button>
        ))}
      </div>
      <div className="dock-body">
        <div className="dock-section">
          <SecHead ic="flag">Goal</SecHead>
          <div style={{ fontWeight: 650 }}>Fix currency posting</div>
          <div className="bar"><i style={{ width: "62%" }} /></div>
          <div className="muted num" style={{ fontSize: 12.5 }}>62% · 5 of 8 criteria met · turn 3</div>
        </div>
        <div className="dock-section">
          <SecHead ic="folder">Workspace</SecHead>
          <dl className="kv">
            <dt>Project</dt><dd style={{ display: "flex", gap: 7, alignItems: "center" }}><ProjectMono projectId="keldra" />keldra</dd>
            <dt>Branch</dt><dd className="mono">feat/invoice-ledger</dd>
            <dt>Worktree</dt><dd className="mono">keldra-wt-3</dd>
            <dt>Machine</dt><dd>This Mac</dd>
            <dt>Open in</dt><dd style={{ display: "flex", gap: 6 }}><button className="chip">VS Code</button><button className="chip">File Explorer</button></dd>
          </dl>
        </div>
        <div className="dock-section">
          <SecHead ic="pr">Pull request #1287</SecHead>
          <dl className="kv">
            <dt>Title</dt><dd>fix(billing): post invoices in ledger currency</dd>
            <dt>Author</dt><dd>ayyesu</dd>
            <dt>Status</dt><dd>Open · checks running</dd>
            <dt>Reviewers</dt><dd><span className="avatar-stack"><span className="av" style={{ background: "#1d6ff2" }}>SK</span><span className="av" style={{ background: "#bc4a1f" }}>JM</span></span></dd>
            <dt>Comments</dt><dd>2</dd>
            <dt>Checks</dt><dd>
              <div className="check-row"><span className="check-ic"><I.check size={10} /></span>ci/unit<span className="muted num" style={{ marginLeft: "auto", fontFamily: "var(--mono)", fontSize: 12 }}>2m 14s</span></div>
              <div className="check-row"><span className="spin" />e2e<span className="muted num" style={{ marginLeft: "auto", fontFamily: "var(--mono)", fontSize: 12 }}>running · 1m 03s</span></div>
              <div className="check-row"><span className="check-ic"><I.check size={10} /></span>lint<span className="muted num" style={{ marginLeft: "auto", fontFamily: "var(--mono)", fontSize: 12 }}>48s</span></div>
            </dd>
          </dl>
        </div>
        <div className="dock-section">
          <SecHead ic="terminal">Project scripts</SecHead>
          <div className="check-row">
            <button className="chip"><I.play size={12} />dev</button>
            <button className="chip"><I.play size={12} />test</button>
            <button className="chip"><I.plus size={12} />Add script</button>
          </div>
        </div>
        <div className="dock-section">
          <SecHead ic="bot">Agents</SecHead>
          <div className="check-row">
            <span className="prov-logo" style={{ background: "#d97757", width: 24, height: 24, borderRadius: 7, fontSize: 11 }}>C</span>
            <span style={{ flex: 1 }}>explore <span className="muted">— tracing currency callers</span></span>
            <span className="spin" /><span className="num muted" style={{ fontFamily: "var(--mono)", fontSize: 12 }}>1m 42s</span>
          </div>
          <div className="check-row">
            <span className="prov-logo" style={{ background: "#111116", width: 24, height: 24, borderRadius: 7, fontSize: 11 }}>X</span>
            <span style={{ flex: 1 }}>reviewer <span className="muted">— done</span></span>
            <span className="check-ic"><I.check size={10} /></span><span className="num muted" style={{ fontFamily: "var(--mono)", fontSize: 12 }}>38s</span>
          </div>
        </div>
      </div>
    </aside>
  );
}

/* ---------------- Providers settings ---------------- */

function AddProviderDialog({ I, children }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger render={children} />
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="dialog-popup">
          <Dialog.Title>Add provider</Dialog.Title>
          <p className="muted" style={{ margin: "0 0 14px" }}>Connect an agent runtime. DAK detects what is installed on this machine and signs in with its own flow.</p>
          <div style={{ display: "grid", gap: 8 }}>
            {[["Claude Code", "Subscription or API key"], ["Codex", "ChatGPT or API key"], ["Cursor Agent", "Cursor subscription"], ["OpenCode", "Local providers, your keys"]].map(([n, s]) => (
              <button key={n} className="file-row" style={{ boxShadow: "inset 0 0 0 1px var(--border-soft)", borderRadius: 10 }}>
                <I.cpu size={16} /><span style={{ flex: 1, textAlign: "left" }}><b>{n}</b><span className="muted" style={{ display: "block", fontSize: 12 }}>{s}</span></span><I.chevR size={14} />
              </button>
            ))}
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
            <Dialog.Close render={<button className="lbtn">Cancel</button>} />
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ProvidersScreen({ I }) {
  const subnav = [
    ["settings", "General"], ["sparkles", "Appearance"], ["key", "Keybindings"],
    ["cpu", "Providers & models"], ["clock", "Scheduled tasks"], ["link", "Connections"],
    ["plug", "Connectors"], ["puzzle", "Integrations"], ["branch", "Source control"],
    ["folder", "Projects"], ["archive", "Archived"], ["bug", "Diagnostics"], ["book", "Licences"],
  ];
  return (
    <section className="screen on">
      <div className="settings-wrap">
        <nav className="settings-subnav" aria-label="Settings sections">
          <h2 style={{ fontSize: 17, margin: "2px 8px 12px" }}>Settings</h2>
          {subnav.map(([ic, label]) => {
            const Ic = I[ic];
            return (
              <button key={label} className={`nav-item ${label.startsWith("Providers") ? "active" : ""}`} style={{ height: 32 }}>
                <Ic size={15} /><span>{label}</span>
              </button>
            );
          })}
        </nav>
        <div className="settings-main">
          <div style={{ display: "flex", alignItems: "flex-start", gap: 14 }}>
            <div style={{ flex: 1 }}>
              <h2>Providers &amp; models</h2>
              <p className="muted" style={{ margin: "4px 0 0" }}>Agent runtimes on <b>This Mac</b>. Updates and sign-in happen here; models appear in the composer.</p>
            </div>
            <AddProviderDialog I={I}>
              <button className="lbtn primary"><I.plus size={15} />Add provider</button>
            </AddProviderDialog>
          </div>

          <div className="set-card" style={{ padding: "4px 18px" }}>
            {PROVIDERS.map((p, i) => (
              <div className="set-row" key={p.id} style={{ alignItems: "flex-start", boxShadow: i === PROVIDERS.length - 1 ? "none" : undefined }}>
                <span className="prov-logo" style={{ background: p.color }}>{p.mono}</span>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap" }}>
                    <span style={{ fontWeight: 650, fontSize: 14.5 }}>{p.name}</span>
                    <span className={`pill ${p.state === "ok" ? "ok" : p.state === "warn" ? "warn" : ""}`}>{p.stateLabel}</span>
                    <span className="mono muted" style={{ fontSize: 11.5 }}>{p.version}</span>
                  </div>
                  <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{p.detail}</div>
                  {p.models.length > 0 && (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                      {p.models.map((m) => <span key={m} className="chip mono" style={{ fontSize: 11.5 }}>{m}</span>)}
                    </div>
                  )}
                  {p.usage.length > 0 && (
                    <div style={{ display: "flex", gap: 22, marginTop: 10, flexWrap: "wrap" }}>
                      {p.usage.map((u) => (
                        <span key={u.label} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                          <span className="muted">{u.label}</span>
                          <span className="usage-track"><i style={{ width: `${u.pct}%` }} /></span>
                          <span className="num muted">{u.pct}%</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center", flex: "none" }}>
                  {p.state === "warn" && <button className="lbtn primary"><I.download size={14} />Update</button>}
                  {p.state === "off" && <button className="lbtn primary">Connect</button>}
                  {p.state === "ok" && <button className="lbtn">Manage</button>}
                  <Menu.Root>
                    <Menu.Trigger render={<button className="icon-btn" aria-label={`${p.name} actions`}><I.dots size={16} /></button>} />
                    <Menu.Portal>
                      <Menu.Positioner side="bottom" align="end" sideOffset={4}>
                        <Menu.Popup className="popup">
                          <Menu.Item className="menu-item"><I.refresh size={15} />Check for updates</Menu.Item>
                          <Menu.Item className="menu-item"><I.key size={15} />API keys</Menu.Item>
                          <Menu.Item className="menu-item"><I.sparkles size={15} />Custom models</Menu.Item>
                          <Menu.Item className="menu-item"><span style={{ color: "var(--red)" }}>Sign out</span></Menu.Item>
                        </Menu.Popup>
                      </Menu.Positioner>
                    </Menu.Portal>
                  </Menu.Root>
                </div>
              </div>
            ))}
          </div>

          <div className="set-card">
            <div className="set-row">
              <div className="grow">
                <div className="lbl">Provider update checks</div>
                <div className="desc">Check connected environments for provider updates automatically.</div>
              </div>
              <span className="switch on" role="switch" aria-checked="true" />
            </div>
            <div className="set-row">
              <div className="grow">
                <div className="lbl">Update all providers</div>
                <div className="desc">Updates every outdated provider on every connected environment at once.</div>
              </div>
              <button className="lbtn"><I.refresh size={14} />Update all</button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------------- frame + comparison ---------------- */

function DirectionScreen({ dir, theme, screen }) {
  const I = ICONS[dir];
  const qs = new URLSearchParams(location.search);
  const longTitle = qs.get("long") === "1";
  const islandState = qs.get("island") ?? "approval";
  const [rail, setRail] = useState(qs.get("rail") === "1");
  const [drawerOpen, setDrawerOpen] = useState(qs.get("drawer") === "1");
  return (
    <Tooltip.Provider>
    <div className={`dir dir-${dir.toLowerCase()} ${rail ? "rail" : ""} ${drawerOpen ? "drawer" : ""}`} data-theme={theme} style={{ height: "100%" }}>
      <div className="window">
        {dir === "B" && <div className="aurora-bg" aria-hidden />}
        <div className="titlebar">
          <button className="icon-btn tb-menu" onClick={() => setDrawer(!drawerOpen)} aria-label="Toggle sidebar drawer"><I.list size={17} /></button>
          <span style={{ width: 10 }} aria-hidden />
          <div className="tb-center"><Island I={I} state={islandState} /></div>
          <div className="win-caption" aria-hidden><span>—</span><span>▢</span><span>✕</span></div>
        </div>
        <div className="shell">
        <div className={dir === "B" ? "side-blur" : undefined} style={{ display: "contents" }}>
          <Sidebar I={I} dir={dir} onToggleRail={() => setRail(!rail)} />
        </div>
        <main className="stage">
          <div className="center">
            {screen === "home" && <HomeScreen I={I} />}
            {screen === "thread" && <ThreadScreen I={I} longTitle={longTitle} />}
            {screen === "providers" && <ProvidersScreen I={I} />}
          </div>
          {screen === "thread" && <Dock I={I} dir={dir} />}
        </main>
        </div>
      </div>
    </div>
    </Tooltip.Provider>
  );
}

const DIR_META = {
  A: { name: "A · Graphite", font: "Geist / Geist Mono", icons: "Phosphor (duotone nav)", blurb: "Precise, dense, near-neutral zinc with an electric-blue accent. The 8px-radius, 13px, tight-tracking system closest to a pro dev tool. Duotone Phosphor nav icons; tabular mono everywhere numbers live." },
  B: { name: "B · Aurora", font: "Onest / JetBrains Mono", icons: "Tabler", blurb: "Soft depth: translucent blurred sidebar over a faint violet-blue wash, 14–18px radii, violet accent, generous shadows. Calmer and more consumer, at the cost of density." },
  C: { name: "C · Studio", font: "Instrument Sans / JetBrains Mono", icons: "Hugeicons free", blurb: "Warm paper tones, larger radii (16–20px), spacious 14px type with bold tight headlines, terracotta accent. Most distinctive, least dense; warmer than the other two by a lot." },
};

export default function App() {
  const params = new URLSearchParams(location.search);
  const dirParam = params.get("dir");
  const theme = params.get("theme") === "dark" ? "dark" : "light";
  const screen = params.get("screen");
  const [dir, setDir] = useState(dirParam ?? "A");
  const [cmpTheme, setCmpTheme] = useState("light");

  if (screen && dirParam) {
    return (
      <div style={{ height: "100vh" }}>
        <DirectionScreen dir={dirParam} theme={theme} screen={screen} />
      </div>
    );
  }

  return (
    <Tooltip.Provider>
      <div className="compare">
        <div className="compare-head">
          <h1>DAK layout — three directions</h1>
          {["A", "B", "C"].map((d) => (
            <button key={d} className={`dir-tab ${dir === d ? "on" : ""}`} onClick={() => setDir(d)}>{DIR_META[d].name}</button>
          ))}
          <span style={{ flex: 1 }} />
          <button className="dir-tab" onClick={() => setCmpTheme(cmpTheme === "light" ? "dark" : "light")}>
            {cmpTheme === "light" ? "Dark" : "Light"}
          </button>
        </div>
        <div className="dir-note">
          <b>{DIR_META[dir].name}</b> — {DIR_META[dir].font} · {DIR_META[dir].icons}. {DIR_META[dir].blurb}
          {" "}All three keep the approved structure (Launcher, status sidebar, stage, dock, status strip, island, update control) and differ in type, icons, depth and colour.
        </div>
        {[["home", "HOME + LAUNCHER"], ["thread", "THREAD + DOCK · APPROVAL"], ["providers", "SETTINGS > PROVIDERS"]].map(([s, label]) => (
          <div key={s}>
            <div className="frame-label">{label} — {DIR_META[dir].name.toUpperCase()}</div>
            <div className="frame">
              <div className="frame-inner">
                <DirectionScreen dir={dir} theme={cmpTheme} screen={s} />
              </div>
            </div>
          </div>
        ))}
      </div>
    </Tooltip.Provider>
  );
}

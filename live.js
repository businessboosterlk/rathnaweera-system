// Starts the app in one of two modes:
//  - sample demo (GitHub Pages, or a plain local file server): made-up data kept in this browser
//  - live (Vercel): private PIN, and every save goes to the database through /api
const APP = "./main-S6YYZODO.js";
const root = document.documentElement;

const call = async (path, method = "GET", body) => {
  const res = await fetch(path, {
    method,
    cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok && !!data, data, error: data?.error || "The system could not be reached. Check the internet connection." };
};
const tryCall = (...a) => call(...a).catch(() => ({ status: 0, ok: false, error: "No internet connection." }));

const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};

const css = `
.live .sample,.live rf-settings section:first-of-type,.live rf-settings section:last-of-type,
.live .upload,.live rf-applicant-form .fld:has(.file-btn){display:none!important}
.lv-door{position:fixed;inset:0;z-index:9999;background:#fff;display:grid;place-items:center;padding:20px}
.lv-door form{width:min(360px,100%);display:grid;gap:14px;text-align:center}
.lv-door img{width:84px;height:84px;margin:0 auto}
.lv-door h1{font-size:20px;margin:0}.lv-door p{margin:0;font-size:14px;color:#4a4c53}
.lv-door input{height:50px;border:1px solid #8a8d96;border-radius:12px;background:#f6f6f9;font-size:20px;text-align:center;letter-spacing:.3em}
.lv-door button,.lv-bar button{height:50px;border:0;border-radius:12px;background:#141417;color:#fff;font-weight:600;font-size:15px;cursor:pointer}
.lv-door button:disabled{opacity:.5}.lv-door .lv-err{color:#a80000;font-weight:600;min-height:20px}
.lv-bar{position:fixed;left:0;right:0;bottom:0;z-index:9998;background:#a80000;color:#fff;padding:12px 16px;display:flex;gap:16px;align-items:center;justify-content:center;font-weight:600}
.lv-bar button{height:38px;padding:0 18px;background:#fff;color:#a80000}
.lv-unsaved .print-bar .btn:last-child{pointer-events:none;opacity:.35}
@media print{.lv-unsaved body{display:none!important}.lv-bar{display:none!important}}`;

/** Ask for the PIN until it is right. */
let door;
function signIn() {
  return (door ??= new Promise((done) => {
    const pin = el("input", { type: "password", inputMode: "numeric", autocomplete: "current-password", maxLength: 12, placeholder: "PIN", ariaLabel: "PIN" });
    const err = el("p", { className: "lv-err" });
    err.setAttribute("role", "alert");
    const go = el("button", { type: "submit", textContent: "Sign in" });
    const form = el("form", {}, el("img", { src: "seal-colour.webp", alt: "" }), el("h1", { textContent: "Rathnaweera Foreign Employment Agency" }), el("p", { textContent: "Enter the owner's PIN." }), pin, err, go);
    const box = el("div", { className: "lv-door" }, form);
    form.onsubmit = async (e) => {
      e.preventDefault();
      go.disabled = true;
      err.textContent = "";
      const r = await tryCall("/api/session", "POST", { pin: pin.value.trim() });
      go.disabled = false;
      if (!r.ok) {
        err.textContent = r.error;
        pin.value = "";
        pin.focus();
        return;
      }
      box.remove();
      door = undefined;
      done();
    };
    document.body.append(box);
    pin.focus();
  }));
}

function startLive({ state, version }) {
  let waiting = null; // newest data not yet in the database
  let busy = false;
  let bar;
  const problem = (text, label, action) => {
    bar?.remove();
    bar = text && el("div", { className: "lv-bar" }, el("span", { textContent: text }), el("button", { type: "button", textContent: label, onclick: action }));
    if (bar) {
      bar.setAttribute("role", "alert");
      document.body.append(bar);
    }
  };
  async function flush() {
    if (busy) return;
    busy = true;
    problem();
    while (waiting) {
      const sending = waiting;
      const r = await tryCall("/api/state", "PUT", { version, state: sending });
      if (r.ok) {
        version = r.data.version;
        if (waiting === sending) waiting = null;
      } else if (r.status === 401) {
        await signIn();
      } else {
        const stuck = r.status === 409 || r.status === 422;
        problem(`NOT SAVED. Do not give a receipt. ${r.error}`, stuck ? "Reload" : "Try again", () => {
          if (!stuck) return flush();
          waiting = null;
          location.reload();
        });
        busy = false;
        return;
      }
    }
    busy = false;
    root.classList.remove("lv-unsaved");
  }
  addEventListener("beforeunload", (e) => waiting && e.preventDefault());
  root.classList.add("live");
  globalThis.rfeaLive = {
    user: { id: "janaka", name: "Janaka", role: "owner", branch: "both", pin: "" },
    state,
    save(next) {
      waiting = next;
      root.classList.add("lv-unsaved");
      setTimeout(flush, 0); // one registration makes several changes: send them together
    },
    async signOut() {
      if (waiting) return problem("Still saving. Wait a moment, then sign out.", "OK", () => flush());
      await tryCall("/api/session", "DELETE");
      location.reload();
    },
  };
}

async function boot() {
  if (location.hostname.endsWith("github.io")) return import(APP);
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  let r = await tryCall("/api/state");
  if (local && r.status === 404) return import(APP);
  document.head.append(el("style", { textContent: css }));
  while (!r.ok) {
    if (r.status === 401) await signIn();
    else {
      // Never fall back to the sample data here: a real receipt could be lost.
      document.body.append(el("div", { className: "lv-door" }, el("form", { onsubmit: () => location.reload() }, el("h1", { textContent: "The system is not available" }), el("p", { textContent: r.error }), el("button", { textContent: "Try again" }))));
      return;
    }
    r = await tryCall("/api/state");
  }
  startLive(r.data);
  return import(APP);
}
boot();

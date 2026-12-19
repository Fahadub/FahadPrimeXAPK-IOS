/* The connect page of the Android app (v2.2): pick the PC, scan its QR code, or type its address.
   The app (MainActivity) finds the PCs and calls app.update(state); this page calls back through window.App.
   Opened in a desktop browser it runs on a stub, which is how it is tested.
   Written for old WebViews too (a phone that never updated it): no ?? or ?., no flat(), no newer DOM calls. */
"use strict";
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  const App = window.App || {
    ready() {}, search() {}, open() {}, address() {}, scanned() {}, forget() {}, lang() {}, cancel() {}, resume() {}, settings() {},
  };

  const flat = (list) => list.reduce((out, x) => out.concat(Array.isArray(x) ? flat(x) : [x]), []);
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    const a = attrs || {};
    for (const k of Object.keys(a)) {
      const v = a[k];
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.indexOf("on") === 0) el.addEventListener(k.slice(2), v);
      else if (k === "text") el.textContent = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of flat(kids)) {
      if (kid === undefined || kid === null || kid === false) continue;
      el.appendChild(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  /** Puts nodes in el in place of what it held. */
  function fill(el, nodes) {
    el.textContent = "";
    for (const n of nodes) el.appendChild(n);
  }

  // ------------------------------------------------------------------ words
  const T = {
    ar: {
      brand: "ريموت", lead: "اختر الكمبيوتر اللي تبي تتحكم فيه", lang_other: "English",
      pcs: "أجهزة الكمبيوتر", searching: "يدور على الكمبيوتر…", none: "ما لقيت كمبيوتر على هذي الشبكة",
      none_sub: "شغّل البرنامج على الكمبيوتر، أو امسح الرمز", again: "دوّر مرة ثانية",
      ready: "جاهز", new_pc: "اضغط واكتب رقم الاقتران", offline: "مو موجود على هذي الشبكة",
      scan: "امسح رمز QR", scan_sub: "اللي يطلع في نافذة البرنامج على الكمبيوتر",
      or: "أو اكتب عنوان الكمبيوتر", addr: "عنوان الكمبيوتر", connect: "اتصال",
      step1: "شغّل البرنامج في الكمبيوتر", step2: "نفس الشبكة", step2_sub: "الجوال والكمبيوتر على نفس الواي فاي أو نقطة الاتصال",
      connecting: "يتصل بـ {pc}…", cancel: "إلغاء", resume: "رجوع إلى {pc}", resume_sub: "الريموت مفتوح",
      scan_hint: "وجّه الكاميرا على رمز QR في شاشة الكمبيوتر",
      cam_denied: "التطبيق يحتاج الكاميرا عشان يمسح الرمز. اسمح له من الإعدادات.",
      cam_error: "ما قدرت أشغّل الكاميرا.", open_settings: "فتح الإعدادات", close: "إغلاق",
      forget_title: "تنسى «{pc}»؟", forget_text: "يروح من القائمة، وتحتاج رقم الاقتران مرة ثانية عشان ترجع له.",
      forget: "نسيان", forget_aria: "نسيان هذا الكمبيوتر",
    },
    en: {
      brand: "Remote", lead: "Pick the PC to control", lang_other: "عربي",
      pcs: "Computers", searching: "Looking for your PC…", none: "No PC found on this network",
      none_sub: "Start the program on the PC, or scan its code", again: "Search again",
      ready: "Ready", new_pc: "Tap and type the pairing code", offline: "Not on this network",
      scan: "Scan the QR code", scan_sub: "The one in the program's window on the PC",
      or: "or type the PC's address", addr: "The PC's address", connect: "Connect",
      step1: "Start the program on the PC", step2: "Same network", step2_sub: "The phone and the PC on the same Wi-Fi or hotspot",
      connecting: "Connecting to {pc}…", cancel: "Cancel", resume: "Back to {pc}", resume_sub: "The remote is open",
      scan_hint: "Point the camera at the QR code on the PC screen",
      cam_denied: "The app needs the camera to scan the code. Allow it in Settings.",
      cam_error: "Couldn't start the camera.", open_settings: "Open Settings", close: "Close",
      forget_title: "Forget “{pc}”?", forget_text: "It leaves the list, and you'll need the pairing code to connect again.",
      forget: "Forget", forget_aria: "Forget this PC",
    },
  };

  let st = { lang: "ar", theme: "dark", searching: true, connecting: null, error: null, session: null, pcs: [] };
  function t(k, vars) {
    const words = T[st.lang] || T.en;
    let s = words[k];
    if (s === undefined) s = T.en[k];
    if (s === undefined) s = k;
    return s.replace(/\{(\w+)\}/g, (_, n) => (vars && vars[n] !== undefined && vars[n] !== null ? vars[n] : ""));
  }
  /** Words with a PC name in them, as nodes: the name goes in a <bdi>, so a Latin name keeps its order inside
      Arabic. (Unicode's isolate marks do the same on a new WebView, but older ones show "MY-PC" as "CP-YM".) */
  function named(k, name) {
    const parts = t(k, { pc: "\u0001" }).split("\u0001");
    const out = [document.createTextNode(parts[0])];
    if (parts.length > 1) out.push(h("bdi", { text: name || "" }), document.createTextNode(parts.slice(1).join("")));
    return out;
  }

  // ------------------------------------------------------------------ icons (the remote's own set)
  const ICONS = {
    screen: '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M9 20h6M12 16.5V20"/>',
    camera: '<path d="M4 8.5a2 2 0 0 1 2-2h2l1.5-2h5L16 6.5h2a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.5"/>',
    chev: '<path d="m9.5 6 6 6-6 6"/>',
    close: '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>',
    trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5"/>',
    wifi: '<path d="M3.5 9.5a12 12 0 0 1 17 0M6.5 12.5a7.5 7.5 0 0 1 11 0M9.5 15.5a3.2 3.2 0 0 1 5 0"/><path d="M12 19h.01"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  };
  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "ic");
    svg.innerHTML = ICONS[name] || "";
    return svg;
  }
  function paintIcons(root) {
    for (const el of $$("[data-icon]", root || document)) {
      if (!el.querySelector("svg")) el.insertBefore(icon(el.getAttribute("data-icon")), el.firstChild);
    }
  }

  // ------------------------------------------------------------------ look
  const lightQuery = matchMedia("(prefers-color-scheme: light)");
  function applyTheme() {
    document.documentElement.setAttribute("data-theme", st.theme);
    const light = st.theme === "light" || (st.theme === "auto" && lightQuery.matches);
    $('meta[name="theme-color"]').setAttribute("content", light ? "#f2f2f7" : "#000000");
  }
  if (lightQuery.addEventListener) lightQuery.addEventListener("change", applyTheme);
  else if (lightQuery.addListener) lightQuery.addListener(applyTheme);

  function applyLang() {
    const root = document.documentElement;
    root.lang = st.lang;
    root.dir = st.lang === "ar" ? "rtl" : "ltr";
    for (const el of $$("[data-t]")) el.textContent = t(el.getAttribute("data-t"));
    for (const el of $$("[data-t-aria]")) el.setAttribute("aria-label", t(el.getAttribute("data-t-aria")));
    $("#btnLang").textContent = t("lang_other");
  }

  // ------------------------------------------------------------------ the list
  function row(o) {
    const ico = o.ico, tone = o.tone, title = o.title, sub = o.sub, end = o.end, onclick = o.onclick, cls = o.cls || "";
    const el = h("div", { class: ("li " + cls).trim() + (onclick ? " tap" : ""), role: onclick ? "button" : null,
      tabindex: onclick ? "0" : null, onclick },
    h("span", { class: "ico " + (tone || "") }, ico ? icon(ico) : null),
    h("span", { class: "tx" }, h("b", {}, h("bdi", {}, title)), sub ? h("small", {}, sub) : null),
    end ? h("span", { class: "end" }, end) : null);
    if (onclick) el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onclick(e); } });
    return el;
  }

  function drawList() {
    const list = $("#pcList");
    const rows = [];
    for (const pc of st.pcs) {
      const name = pc.name || pc.ip || "PC";
      let sub;
      if (pc.online) sub = [pc.paired ? t("ready") : t("new_pc"), " · ", h("span", { class: "ip" }, pc.ip)];
      else sub = t("offline");
      let end = null;
      if (pc.online) end = h("span", { class: "chev" }, icon("chev"));
      else if (pc.saved) {
        end = h("button", { class: "forget", type: "button", "aria-label": t("forget_aria"),
          onclick: (e) => { e.stopPropagation(); askForget(pc); } }, icon("trash"));
      }
      rows.push(row({ ico: "screen", tone: pc.online ? "blue" : "off", title: name, sub, end,
        onclick: () => { clearError(); App.open(pc.id); } }));
    }
    const anyOnline = st.pcs.some((p) => p.online);
    if (st.searching) {
      rows.push(row({ ico: null, tone: "ghost", title: t("searching"), cls: "quiet", end: h("span", { class: "spinner" }) }));
    } else {
      if (!anyOnline) rows.push(row({ ico: "wifi", tone: "off", title: t("none"), sub: t("none_sub"), cls: "quiet" }));
      rows.push(row({ ico: "search", tone: "ghost", title: t("again"), cls: "again", onclick: () => { clearError(); App.search(); } }));
    }
    fill(list, rows);
    $("#help").hidden = anyOnline;
  }

  function clearError() {
    st.error = null;
    $("#err").hidden = true;
  }

  function render() {
    applyTheme();
    applyLang();
    $("#screen-connecting").hidden = !st.connecting;
    $("#screen-list").hidden = !!st.connecting;
    if (st.connecting) fill($("#connectingText"), named("connecting", st.connecting));
    $("#btnResume").hidden = !st.session;
    if (st.session) fill($("#resumeTitle"), named("resume", st.session));
    const err = $("#err");
    err.textContent = st.error || "";
    err.hidden = !st.error;
    drawList();
  }

  // ------------------------------------------------------------------ a sheet (forget a PC)
  const dialog = {
    open(o) {
      const kids = [h("span", { class: "big red" }, icon("trash")), h("h3", null, o.title), h("p", { class: "dtext", text: o.text })];
      for (const b of o.buttons) kids.push(h("button", { class: "btn wide " + b.cls, type: "button", onclick: b.onclick }, b.label));
      fill($("#dlgBody"), kids);
      $("#dialog").hidden = false;
    },
    close() {
      $("#dialog").hidden = true;
      fill($("#dlgBody"), []);
    },
  };
  function askForget(pc) {
    dialog.open({
      title: named("forget_title", pc.name || pc.ip), text: t("forget_text"),
      buttons: [
        { label: t("forget"), cls: "red", onclick: () => { dialog.close(); App.forget(pc.id); } },
        { label: t("cancel"), cls: "gray", onclick: () => dialog.close() },
      ],
    });
  }

  // ------------------------------------------------------------------ the QR scanner
  const scanner = {
    on: false,
    stream: null,
    timer: 0,
    canvas: null,
    camera() {
      const want = { video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false };
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) return navigator.mediaDevices.getUserMedia(want);
      const old = navigator.webkitGetUserMedia || navigator.getUserMedia;
      if (!old) return Promise.reject(new Error("no camera"));
      return new Promise((ok, no) => old.call(navigator, { video: true, audio: false }, ok, no));
    },
    open() {
      if (this.on) return;
      this.on = true;
      clearError();
      $("#scanner").hidden = false;
      $("#scanError").hidden = true;
      $("#scanHint").hidden = false;
      this.camera().then((stream) => {
        if (!this.on) { stream.getTracks().forEach((tr) => tr.stop()); return; }
        this.stream = stream;
        const v = $("#video");
        if ("srcObject" in v) v.srcObject = stream; else v.src = URL.createObjectURL(stream);
        const played = v.play();
        if (played && played.catch) played.catch(() => {});
        this.loop();
      }).catch((e) => {
        if (this.on) this.fail(e);
      });
    },
    loop() {
      const v = $("#video");
      const c = this.canvas || (this.canvas = document.createElement("canvas"));
      const ctx = c.getContext("2d", { willReadFrequently: true });
      const step = () => {
        if (!this.on) return;
        if (v.readyState >= 2 && v.videoWidth && window.jsQR) {
          const scale = Math.min(1, 800 / Math.max(v.videoWidth, v.videoHeight));
          const w = Math.round(v.videoWidth * scale);
          const hh = Math.round(v.videoHeight * scale);
          if (c.width !== w || c.height !== hh) { c.width = w; c.height = hh; }
          ctx.drawImage(v, 0, 0, w, hh);
          const code = window.jsQR(ctx.getImageData(0, 0, w, hh).data, w, hh, { inversionAttempts: "attemptBoth" });
          if (code && code.data) { this.found(code.data); return; }
        }
        this.timer = setTimeout(step, 120);
      };
      step();
    },
    found(text) {
      if (navigator.vibrate) navigator.vibrate(25);
      this.close();
      App.scanned(text);
    },
    fail(e) {
      const denied = e && (e.name === "NotAllowedError" || e.name === "SecurityError" || e.name === "PermissionDeniedError");
      $("#scanHint").hidden = true;
      $("#scanErrorText").textContent = t(denied ? "cam_denied" : "cam_error");
      $("#btnCamSettings").hidden = !denied;
      $("#scanError").hidden = false;
    },
    stop() {
      clearTimeout(this.timer);
      if (this.stream) this.stream.getTracks().forEach((tr) => tr.stop());
      this.stream = null;
      const v = $("#video");
      if ("srcObject" in v) v.srcObject = null; else v.src = "";
    },
    close() {
      this.on = false;
      this.stop();
      $("#scanner").hidden = true;
    },
  };

  // ------------------------------------------------------------------ the app's side
  window.app = {
    update(s) {
      const openScanner = !!s.scan;
      st = Object.assign({}, st, s);
      render();
      if (openScanner && !st.connecting) scanner.open();
      if (st.connecting) scanner.close();
    },
    /** The phone's Back button: true when it closed something here. */
    back() {
      if (!$("#dialog").hidden) { dialog.close(); return true; }
      if (scanner.on) { scanner.close(); return true; }
      if (st.connecting) { App.cancel(); return true; }
      return false;
    },
    /** The remote is on screen now. */
    hidden() {
      scanner.close();
      dialog.close();
    },
  };

  function tapToo(el, fn) {
    el.addEventListener("click", fn);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } });
  }

  function boot() {
    paintIcons();
    render();
    tapToo($("#btnScan"), () => scanner.open());
    tapToo($("#btnResume"), () => App.resume());
    $("#btnLang").addEventListener("click", () => App.lang(st.lang === "ar" ? "en" : "ar"));
    $("#btnCancel").addEventListener("click", () => App.cancel());
    $("#btnScanClose").addEventListener("click", () => scanner.close());
    $("#btnCamSettings").addEventListener("click", () => { scanner.close(); App.settings(); });
    for (const el of $$("[data-dialog-close]")) el.addEventListener("click", () => dialog.close());
    $("#addrForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const v = $("#addr").value.trim();
      if (!v) { $("#addr").focus(); return; }
      $("#addr").blur();
      clearError();
      App.address(v);
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { scanner.close(); return; }
      if (!st.connecting) App.search();
    });
    // look again now and then while the list is open (a PC that starts its program shows up by itself)
    setInterval(() => {
      if (!document.hidden && !st.connecting && !st.searching && !scanner.on && $("#dialog").hidden) App.search();
    }, 8000);
    App.ready();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();

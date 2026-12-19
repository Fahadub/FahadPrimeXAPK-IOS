/* The pairing page on the PC: QR code, number, networks and devices, updated live. Only served to this PC. */
"use strict";
(() => {
  const $ = (s) => document.querySelector(s);
  const T = {
    ar: {
      brand: "ريموت",
      title: "اربط جوالك",
      lead: "امسح الرمز بكاميرا الجوال. يفتح الريموت في متصفح الآيفون أو الأندرويد ويكون مقترناً مباشرة.",
      new_code: "رمز جديد",
      left: "صالح لمرة واحدة · يتغيّر خلال {m} دقيقة",
      code_label: "أو اكتب هذا الرقم",
      code_help: "في صفحة الريموت أو في تطبيق أندرويد. يتغيّر بعد كل استخدام.",
      paused: "أُوقف الرقم مؤقتاً لأن أرقاماً خاطئة كثيرة جُرّبت على هذه الشبكة. رمز QR ما زال يعمل، أو اضغط «رمز جديد» لرقم جديد.",
      net_label: "على أي شبكة الجوال؟",
      net_help: "رمز QR يحمل عنوان الكمبيوتر على الشبكة المختارة. اختر الشبكة التي يتصل بها الجوال.",
      best: "الأنسب",
      no_net: "الكمبيوتر غير متصل بأي شبكة الآن. اتصل بالواي فاي أو بنقطة اتصال الجوال.",
      devices_label: "الأجهزة المقترنة",
      no_devices: "لا يوجد جهاز بعد",
      web: "متصفح", app: "تطبيق أندرويد", signed_out: "خارج الجلسة",
      joined: "✓ تم ربط «{name}»",
      firewall: "جدار حماية ويندوز قد يمنع الجوال على نقطة الاتصال والشبكات العامة. شغّل allow_firewall.bat مرة واحدة ووافق على الصلاحية.",
      how1_t: "نفس الشبكة",
      how1: "الجوال والكمبيوتر على نفس الواي فاي، أو أحدهما متصل بنقطة اتصال الآخر. لا يلزم إنترنت.",
      how2_t: "امسح أو اكتب",
      how2: "امسح الرمز بالكاميرا، أو اكتب الرقم في الصفحة التي تفتح على الجوال أو في تطبيق أندرويد.",
      how3_t: "ثبّته على الشاشة",
      how3: "في الآيفون: مشاركة ← «إضافة إلى الشاشة الرئيسية». في أندرويد: قائمة كروم ← «تثبيت التطبيق».",
      hotspot_t: "بدون واي فاي",
      hotspot1: "شغّل نقطة الاتصال في الجوال واربط الكمبيوتر بها؛ ستظهر هنا شبكة جديدة باسم «نقطة اتصال الآيفون» أو «نقطة اتصال الجوال».",
      hotspot2: "أو شغّل «نقطة الاتصال المحمولة» في ويندوز واربط الجوال بها، أو استخدم كابل USB مع مشاركة الإنترنت.",
      android_t: "تطبيق أندرويد",
      android1: "اكتب الرقم أعلاه في التطبيق ثم اختر رمز PIN.",
      android2: "إذا لم يجد التطبيق الكمبيوتر، اختر «إدخال عنوان الكمبيوتر يدوياً» واكتب:",
      foot: "هذه الصفحة تظهر على هذا الكمبيوتر فقط · الإصدار",
    },
    en: {
      brand: "Remote",
      title: "Connect your phone",
      lead: "Scan the code with the phone camera. The remote opens in the browser on iPhone or Android, already paired.",
      new_code: "New code",
      left: "Works once · changes in {m} min",
      code_label: "Or type this number",
      code_help: "On the remote page or in the Android app. It changes after each use.",
      paused: "The number is paused: many wrong numbers were tried on this network. The QR code still works, or press New code for a new number.",
      net_label: "Which network is the phone on?",
      net_help: "The QR code carries this PC's address on the network you pick. Choose the one the phone is connected to.",
      best: "Best",
      no_net: "This PC isn't on any network right now. Join Wi-Fi or the phone's hotspot.",
      devices_label: "Paired devices",
      no_devices: "No devices yet",
      web: "Browser", app: "Android app", signed_out: "Signed out",
      joined: "✓ “{name}” is connected",
      firewall: "Windows Firewall may block phones on hotspots and public networks. Run allow_firewall.bat once and accept the prompt.",
      how1_t: "Same network",
      how1: "The phone and the PC on the same Wi-Fi, or one of them on the other's hotspot. No internet needed.",
      how2_t: "Scan or type",
      how2: "Scan the code with the camera, or type the number on the page that opens on the phone, or in the Android app.",
      how3_t: "Keep it on the Home Screen",
      how3: "iPhone: Share → “Add to Home Screen”. Android: Chrome menu → “Install app”.",
      hotspot_t: "No Wi-Fi",
      hotspot1: "Turn on the phone's hotspot and join it from this PC; a new network called “iPhone hotspot” or “Phone hotspot” shows up here.",
      hotspot2: "Or turn on Windows “Mobile hotspot” and join it from the phone, or use a USB cable with tethering.",
      android_t: "Android app",
      android1: "Type the number above in the app, then choose a PIN.",
      android2: "If the app can't find the PC, choose “Enter the PC address manually” and type:",
      foot: "This page only opens on this PC · version",
    },
  };
  let lang = localStorage.getItem("wr.pair_lang") || ((navigator.language || "").toLowerCase().startsWith("ar") ? "ar" : "en");
  const t = (k, vars) => String(T[lang][k] ?? T.en[k] ?? k).replace(/\{(\w+)\}/g, (_, v) => (vars && vars[v] !== undefined ? vars[v] : ""));

  let chosen = "";       // the network address picked by the user ("" = the best one)
  let shownUrl = "";
  let known = null;      // device ids seen so far (to say "connected" when a new one appears)
  let last = null;

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }

  function applyLang() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    for (const e of document.querySelectorAll("[data-t]")) e.textContent = t(e.dataset.t);
    for (const b of document.querySelectorAll("#langSeg button")) b.setAttribute("aria-pressed", String(b.dataset.v === lang));
    if (last) render(last);
  }

  function render(s) {
    last = s;
    $("#pcName").textContent = s.pc_name;
    $("#version").textContent = s.version;
    const code = $("#code");  // two groups of three, easier to read out and to type
    code.replaceChildren(document.createTextNode(s.code.slice(0, 3)), el("span", "gap"), document.createTextNode(s.code.slice(3)));
    code.hidden = s.code_paused > 0;  // someone guessed on the network: the number does not work right now
    $("#codePaused").textContent = t("paused");
    $("#codePaused").hidden = !(s.code_paused > 0);
    $("#qrLeft").textContent = t("left", { m: Math.max(1, Math.ceil(s.link_left / 60)) });
    if (s.url !== shownUrl) {
      shownUrl = s.url;
      $("#qr").src = "/pairing/qr.svg?ip=" + encodeURIComponent(s.ip) + "&v=" + encodeURIComponent(s.url.slice(-6));
      $("#qrUrl").textContent = s.url.replace(/\/p\/.*/, "/p/…");
    }
    $("#qr").alt = s.url;
    $("#manualAddr").textContent = s.ip ? s.ip : "—";

    const nets = $("#nets");
    nets.replaceChildren();
    if (!s.networks.length) nets.append(el("p", "note warn", t("no_net")));
    s.networks.forEach((n, i) => {
      const row = el("label", "net");
      const input = document.createElement("input");
      input.type = "radio"; input.name = "net"; input.value = n.ip; input.checked = n.ip === s.ip;
      input.addEventListener("change", () => { chosen = n.ip; poll(); });
      const text = el("span", "net-text");
      text.append(el("b", "", lang === "ar" ? n.label_ar : n.label_en), el("span", "mono", n.ip + (n.name ? "  ·  " + n.name : "")));
      row.append(input, text);
      if (i === 0 && s.networks.length > 1) row.append(el("span", "tag ok", t("best")));
      nets.append(row);
    });

    $("#firewall").textContent = t("firewall");
    $("#firewall").hidden = s.firewall !== false;

    $("#devCount").textContent = `${s.devices.length} / ${s.max}`;
    const list = $("#devs");
    list.replaceChildren();
    if (!s.devices.length) list.append(el("li", "empty", t("no_devices")));
    for (const d of s.devices) {
      const li = el("li");
      li.append(el("span", "dot " + (d.connected ? "live" : "")), el("span", "", d.name),
        el("span", "faint", (d.kind === "web" ? t("web") : t("app")) + (d.connected ? "" : " · " + t("signed_out"))));
      list.append(li);
    }
    const ids = new Set(s.devices.map((d) => d.id));
    if (known) {
      const fresh = s.devices.find((d) => !known.has(d.id));
      if (fresh) {
        const box = $("#joined");
        box.textContent = t("joined", { name: fresh.name });
        box.hidden = false;
        setTimeout(() => { box.hidden = true; }, 9000);
      }
    }
    known = ids;
  }

  async function poll() {
    try {
      const r = await fetch("/pairing/state?ip=" + encodeURIComponent(chosen), { cache: "no-store" });
      if (r.ok) render(await r.json());
    } catch { /* the program was closed: keep the last state on screen */ }
  }

  document.addEventListener("DOMContentLoaded", () => {
    for (const b of document.querySelectorAll("#langSeg button")) {
      b.addEventListener("click", () => { lang = b.dataset.v; localStorage.setItem("wr.pair_lang", lang); applyLang(); });
    }
    $("#btnNew").addEventListener("click", async () => {
      await fetch("/pairing/new", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      poll();
    });
    applyLang();
    poll();
    setInterval(poll, 2000);
  });
})();

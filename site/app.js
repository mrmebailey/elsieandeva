(() => {
  "use strict";

  const LAPSE_DIR = "my_lapse/";
  const VIDEO = LAPSE_DIR + "timelapse.mp4";
  const PAGE_SIZE = 48;
  const IMG_RE = /\.(jpe?g|png|webp|gif)$/i;

  /* ================= Timelapse ================= */
  const video = document.getElementById("lapse");
  const missing = document.getElementById("videoMissing");
  const updated = document.getElementById("lapseUpdated");

  const source = video.querySelector("source");
  const missingText = missing.querySelector("p");
  const missingHTML = missingText.innerHTML;
  let lastVersion = null;
  let fileExists = false;

  // Ask the server whether the video exists and when it last changed. Putting
  // that time in the URL means browsers fetch the new file after each rebuild
  // instead of a stale cached copy. Re-checks every 30s, so the page picks up
  // a new or rebuilt timelapse without a refresh.
  function checkVideo() {
    fetch(VIDEO, { method: "HEAD", cache: "no-store" })
      .then((res) => {
        if (!res.ok) throw new Error(res.status);
        fileExists = true;
        const lm = res.headers.get("Last-Modified");
        const d = lm ? new Date(lm) : null;
        const version = d ? String(d.getTime()) : "1";
        if (d) updated.textContent = "Updated " + d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
        // Only swap the source when the file changed, and never mid-playback.
        if (version !== lastVersion && (video.paused || !lastVersion)) {
          lastVersion = version;
          source.src = VIDEO + "?v=" + version;
          video.load();
        }
      })
      .catch(() => {
        fileExists = false;
        showMissing();
      });
  }
  checkVideo();
  setInterval(checkVideo, 30000);

  video.addEventListener("loadeddata", () => { missing.hidden = true; });
  source.addEventListener("error", () => { if (fileExists) showUnplayable(); });

  function showMissing() {
    missingText.innerHTML = missingHTML;
    missing.hidden = false;
  }
  function showUnplayable() {
    missingText.innerHTML = "<strong>Found the timelapse, but this browser can't play it.</strong><br>" +
      'Try the <a href="' + VIDEO + '" style="color:#fff">direct link</a> or the Download button.';
    missing.hidden = false;
  }

  // Default to slow motion: the raw timelapse runs at 25 photos a second,
  // far too fast to see anything. defaultPlaybackRate survives video.load()
  // (which happens whenever the timelapse is rebuilt); playbackRate alone doesn't.
  function setSpeed(rate) {
    video.defaultPlaybackRate = rate;
    video.playbackRate = rate;
  }
  const speedBtns = document.querySelectorAll(".speeds button");
  const startBtn = document.querySelector(".speeds button.on") || speedBtns[0];
  if (startBtn) setSpeed(parseFloat(startBtn.dataset.speed));
  speedBtns.forEach((b) => {
    b.addEventListener("click", () => {
      speedBtns.forEach((x) => x.classList.toggle("on", x === b));
      setSpeed(parseFloat(b.dataset.speed));
    });
  });
  // Some browsers reset the rate when new media loads; put it back.
  video.addEventListener("loadedmetadata", () => {
    const on = document.querySelector(".speeds button.on");
    if (on) setSpeed(parseFloat(on.dataset.speed));
  });

  /* ---------- Player bar: progress, play/pause, full screen ---------- */
  // Our own bar replaces the browser's controls, which hide while playing.
  // Times are shown at the chosen speed, so 0.1x shows how long it really takes.
  const tv = document.querySelector(".tv");
  const player = document.getElementById("player");
  const plPlay = document.getElementById("plPlay");
  const plSeek = document.getElementById("plSeek");
  const plTime = document.getElementById("plTime");
  const plFull = document.getElementById("plFull");
  let seeking = false;

  video.controls = false;
  player.hidden = false;

  function fmt(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    sec = Math.round(sec);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
  }
  function drawProgress() {
    const d = video.duration;
    const rate = video.playbackRate || 1;
    const frac = d > 0 ? video.currentTime / d : 0;
    if (!seeking) plSeek.value = Math.round(frac * 1000);
    plSeek.style.setProperty("--pct", (plSeek.value / 10) + "%");
    plTime.textContent = fmt(video.currentTime / rate) + " / " + fmt((d || 0) / rate);
  }
  let raf = 0;
  function tick() { drawProgress(); raf = video.paused ? 0 : requestAnimationFrame(tick); }

  function togglePlay() {
    if (video.paused || video.ended) video.play().catch(() => {});
    else video.pause();
  }
  plPlay.addEventListener("click", togglePlay);
  video.addEventListener("click", togglePlay);
  video.addEventListener("play", () => {
    tv.classList.add("playing");
    plPlay.setAttribute("aria-label", "Pause");
    if (!raf) raf = requestAnimationFrame(tick);
  });
  video.addEventListener("pause", () => {
    tv.classList.remove("playing");
    plPlay.setAttribute("aria-label", "Play");
    drawProgress();
  });
  ["loadedmetadata", "durationchange", "timeupdate", "ratechange", "seeked", "emptied"]
    .forEach((ev) => video.addEventListener(ev, drawProgress));

  plSeek.addEventListener("input", () => {
    seeking = true;
    if (video.duration > 0) video.currentTime = (plSeek.value / 1000) * video.duration;
    drawProgress();
  });
  plSeek.addEventListener("change", () => { seeking = false; drawProgress(); });

  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  function toggleFull() {
    if (fsEl()) {
      (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    } else if (tv.requestFullscreen) {
      tv.requestFullscreen().catch(() => {});
    } else if (tv.webkitRequestFullscreen) {
      tv.webkitRequestFullscreen();
    } else if (video.webkitEnterFullscreen) {
      video.webkitEnterFullscreen(); // iPhone: only the video itself can go full screen
    }
  }
  function onFsChange() {
    const on = fsEl() === tv;
    tv.classList.toggle("is-full", on);
    plFull.setAttribute("aria-label", on ? "Exit full screen" : "Full screen");
  }
  plFull.addEventListener("click", toggleFull);
  video.addEventListener("dblclick", toggleFull);
  document.addEventListener("fullscreenchange", onFsChange);
  document.addEventListener("webkitfullscreenchange", onFsChange);

  // Keyboard shortcuts when the lightbox isn't open: space/k play, f full screen.
  document.addEventListener("keydown", (e) => {
    if (!document.getElementById("lightbox").hidden) return;
    if (e.target.closest("input, textarea, select, button, a")) return;
    const r = tv.getBoundingClientRect();
    const onScreen = r.bottom > 0 && r.top < innerHeight;
    if (!onScreen && !fsEl()) return;
    if (e.key === " " || e.key === "k") { e.preventDefault(); togglePlay(); }
    else if (e.key === "f") toggleFull();
  });

  /* ================= Boops ================= */
  const boops = { Elsie: 0, Eva: 0 };
  const boopCount = document.getElementById("boopCount");
  const noises = ["mrrp!", "mew!", "prrrt?", "meow!", "purrrr…", "mrow!"];
  document.querySelectorAll(".boop").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const cat = btn.dataset.cat;
      boops[cat]++;
      btn.textContent = noises[Math.floor(Math.random() * noises.length)];
      clearTimeout(btn._t);
      btn._t = setTimeout(() => (btn.textContent = "Boop " + cat), 900);
      boopCount.textContent = `Boops so far: Elsie ${boops.Elsie} · Eva ${boops.Eva}`;
      burstPaws(e.clientX || innerWidth / 2, e.clientY || innerHeight / 2);
    });
  });

  function burstPaws(x, y) {
    for (let i = 0; i < 5; i++) {
      const p = document.createElement("span");
      p.className = "float-paw";
      p.textContent = Math.random() < 0.2 ? "💕" : "🐾";
      p.style.left = x - 14 + "px";
      p.style.top = y - 14 + "px";
      p.style.setProperty("--dx", (Math.random() * 120 - 60).toFixed(0) + "px");
      p.style.setProperty("--rot", (Math.random() * 80 - 40).toFixed(0) + "deg");
      p.style.animationDelay = i * 60 + "ms";
      document.body.appendChild(p);
      setTimeout(() => p.remove(), 1400);
    }
  }

  /* ================= Photos ================= */
  const gallery = document.getElementById("gallery");
  const countEl = document.getElementById("photoCount");
  const emptyEl = document.getElementById("galleryEmpty");
  const moreBtn = document.getElementById("loadMore");

  let photos = [];   // [{ src, thumb, name }] oldest -> newest
  let order = "new";
  let shown = 0;

  // 1st choice: my_lapse/photos.json (written by update-gallery.py, includes thumbnails).
  // Fallback: read the web server's directory listing of my_lapse/.
  loadFromManifest()
    .catch(loadFromListing)
    .then((list) => {
      photos = list;
      render(true);
    })
    .catch(() => {
      countEl.textContent = "No photos yet";
      emptyEl.hidden = false;
    });

  async function loadFromManifest() {
    const res = await fetch(LAPSE_DIR + "photos.json", { cache: "no-store" });
    if (!res.ok) throw new Error("no manifest");
    const data = await res.json();
    const items = (Array.isArray(data) ? data : data.photos || []).map((p) =>
      typeof p === "string"
        ? { src: LAPSE_DIR + p, thumb: LAPSE_DIR + p, name: p }
        : { src: LAPSE_DIR + p.file, thumb: LAPSE_DIR + (p.thumb || p.file), name: p.file }
    );
    if (!items.length) throw new Error("empty manifest");
    return sortByName(items);
  }

  async function loadFromListing() {
    const res = await fetch(LAPSE_DIR, { cache: "no-store" });
    if (!res.ok) throw new Error("no listing");
    const doc = new DOMParser().parseFromString(await res.text(), "text/html");
    const seen = new Set();
    const items = [];
    doc.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href");
      if (!href || href.includes("/") || href.startsWith("?")) return; // skip dirs, sort links, parents
      const name = decodeURIComponent(href);
      if (!IMG_RE.test(name) || seen.has(name)) return;
      seen.add(name);
      items.push({ src: LAPSE_DIR + href, thumb: LAPSE_DIR + href, name });
    });
    if (!items.length) throw new Error("no photos");
    return sortByName(items);
  }

  function sortByName(items) {
    return items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  function ordered() {
    return order === "new" ? photos.slice().reverse() : photos;
  }

  // Turn filenames like 2026-12-05_14-30-00.jpg / 20261205_143000.jpg / img_1733409000.jpg
  // into something friendlier. Falls back to the filename.
  function prettyName(name) {
    const base = name.replace(IMG_RE, "");
    let m = base.match(/(\d{4})[-_]?(\d{2})[-_]?(\d{2})[T_\- ]?(\d{2})[-_:]?(\d{2})(?:[-_:]?(\d{2}))?/);
    if (m) {
      const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
      if (!isNaN(d)) return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    }
    m = base.match(/(\d{4})[-_]?(\d{2})[-_]?(\d{2})/);
    if (m) {
      const d = new Date(+m[1], +m[2] - 1, +m[3]);
      if (!isNaN(d)) return d.toLocaleDateString(undefined, { dateStyle: "medium" });
    }
    m = base.match(/(?:^|\D)(1[5-9]\d{8})(?:\D|$)/); // unix seconds
    if (m) return new Date(+m[1] * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    return name;
  }

  const io = "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting) {
            const img = en.target;
            img.src = img.dataset.src;
            io.unobserve(img);
          }
        });
      }, { rootMargin: "300px" })
    : null;

  function render(reset) {
    if (reset) { gallery.innerHTML = ""; shown = 0; }
    const list = ordered();
    countEl.textContent = `${list.length} photo${list.length === 1 ? "" : "s"} in the basket`;
    const next = list.slice(shown, shown + PAGE_SIZE);
    const frag = document.createDocumentFragment();
    next.forEach((p, i) => {
      const idx = shown + i;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "thumb";
      btn.setAttribute("aria-label", "Open photo " + prettyName(p.name));
      const img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      img.addEventListener("load", () => img.classList.add("loaded"));
      if (io) { img.dataset.src = p.thumb; io.observe(img); } else { img.loading = "lazy"; img.src = p.thumb; }
      const cap = document.createElement("span");
      cap.className = "cap";
      cap.textContent = prettyName(p.name);
      btn.append(img, cap);
      btn.addEventListener("click", () => openLightbox(idx));
      frag.appendChild(btn);
    });
    gallery.appendChild(frag);
    shown += next.length;
    moreBtn.hidden = shown >= list.length;
    if (!moreBtn.hidden) moreBtn.textContent = `Show more photos (${list.length - shown} left)`;
  }

  moreBtn.addEventListener("click", () => render(false));

  document.querySelectorAll(".sort button").forEach((b) => {
    b.addEventListener("click", () => {
      if (order === b.dataset.order) return;
      order = b.dataset.order;
      document.querySelectorAll(".sort button").forEach((x) => x.classList.toggle("on", x === b));
      render(true);
    });
  });

  /* ================= Lightbox ================= */
  const lb = document.getElementById("lightbox");
  const lbImg = document.getElementById("lbImg");
  const lbCaption = document.getElementById("lbCaption");
  const lbPos = document.getElementById("lbPos");
  const lbOpen = document.getElementById("lbOpen");
  const lbPlay = document.getElementById("lbPlay");
  let current = 0;
  let timer = null;
  let lastFocus = null;

  function openLightbox(i) {
    lastFocus = document.activeElement;
    lb.hidden = false;
    document.body.style.overflow = "hidden";
    show(i);
    document.getElementById("lbClose").focus();
  }

  function closeLightbox() {
    stopShow();
    lb.hidden = true;
    document.body.style.overflow = "";
    if (lastFocus) lastFocus.focus();
  }

  function show(i) {
    const list = ordered();
    current = (i + list.length) % list.length;
    const p = list[current];
    lbImg.src = p.src;
    lbImg.alt = "Photo of Elsie and Eva, " + prettyName(p.name);
    lbCaption.textContent = prettyName(p.name);
    lbPos.textContent = `${current + 1} / ${list.length}`;
    lbOpen.href = p.src;
    // warm the cache for the neighbours so arrowing feels instant
    [current + 1, current - 1].forEach((n) => {
      const q = list[(n + list.length) % list.length];
      if (q) new Image().src = q.src;
    });
  }

  function startShow() {
    lbPlay.textContent = "⏸ Pause";
    timer = setInterval(() => show(current + 1), 4000);
  }
  function stopShow() {
    clearInterval(timer);
    timer = null;
    lbPlay.textContent = "▶ Slideshow";
  }

  document.getElementById("lbPrev").addEventListener("click", () => { stopShow(); show(current - 1); });
  document.getElementById("lbNext").addEventListener("click", () => { stopShow(); show(current + 1); });
  document.getElementById("lbClose").addEventListener("click", closeLightbox);
  lbPlay.addEventListener("click", () => (timer ? stopShow() : startShow()));
  lb.addEventListener("click", (e) => { if (e.target === lb) closeLightbox(); });

  document.addEventListener("keydown", (e) => {
    if (lb.hidden) return;
    if (e.key === "Escape") closeLightbox();
    else if (e.key === "ArrowRight") { stopShow(); show(current + 1); }
    else if (e.key === "ArrowLeft") { stopShow(); show(current - 1); }
    else if (e.key === " ") { e.preventDefault(); timer ? stopShow() : startShow(); }
  });

  // swipe on phones
  let touchX = null;
  lb.addEventListener("touchstart", (e) => { touchX = e.touches[0].clientX; }, { passive: true });
  lb.addEventListener("touchend", (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 50) { stopShow(); show(current + (dx < 0 ? 1 : -1)); }
    touchX = null;
  });
})();

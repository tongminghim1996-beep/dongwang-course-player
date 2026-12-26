(function (global) {
  'use strict';

  const ID3 = global.CoursePlayer.ID3;
  const MD = global.CoursePlayer.Markdown;

  const PREFS_KEY = 'dongwang_course_player_prefs_v1';
  const PROGRESS_KEY = 'dongwang_course_player_progress_v1';
  const MAX_SAVED_COURSES = 30;
  const FONT_STEPS = [
    { px: 17, label: '小' },
    { px: 19, label: '标准' },
    { px: 21, label: '偏大' },
    { px: 24, label: '特大' },
  ];
  const PLAY_PATH = 'M7 4.2 20 12 7 19.8Z';
  const PAUSE_PATH = 'M6.5 4.5H10.5V19.5H6.5ZM13.5 4.5H17.5V19.5H13.5Z';

  const el = {
    title: document.getElementById('course-title'),
    openBtn: document.getElementById('open-btn'),
    welcomeOpenBtn: document.getElementById('welcome-open-btn'),
    fileInput: document.getElementById('file-input'),
    transcriptInput: document.getElementById('transcript-input'),
    audio: document.getElementById('audio'),
    seek: document.getElementById('seek'),
    timeNow: document.getElementById('time-now'),
    timeTotal: document.getElementById('time-total'),
    speed: document.getElementById('speed'),
    backBtn: document.getElementById('back-btn'),
    playBtn: document.getElementById('play-btn'),
    playShape: document.getElementById('play-shape'),
    forwardBtn: document.getElementById('forward-btn'),
    prefsBtn: document.getElementById('prefs-btn'),
    prefsPanel: document.getElementById('prefs-panel'),
    fontDec: document.getElementById('font-dec'),
    fontInc: document.getElementById('font-inc'),
    fontLabel: document.getElementById('font-label'),
    themeOpts: Array.from(document.querySelectorAll('.theme-opt')),
    autoScrollOpts: Array.from(document.querySelectorAll('.autoscroll-opt')),
    status: document.getElementById('status'),
    reader: document.getElementById('reader'),
    article: document.getElementById('article'),
    jumpCurrentBtn: document.getElementById('jump-current-btn'),
    jumpCurrentLabel: document.getElementById('jump-current-label'),
    dropOverlay: document.getElementById('drop-overlay'),
  };

  const state = {
    blobUrl: null,
    currentCourseId: null,
    currentFile: null,
    currentMeta: null,
    currentText: '',
    currentCourseMeta: null,
    currentTitle: '',
    needsDurationReflow: false,
    renderedCues: [],
    activeCueIndex: -1,
    isScrubbing: false,
    pendingSeek: null,
    pendingAutoplay: false,
    lastScrubCommit: 0,
    lastSavedAt: 0,
    statusTimer: null,
    followPaused: false,
    programmaticScrollUntil: 0,
    lastAutoScrollTarget: null,
    touchStartY: null,
    prefs: {
      fontIdx: 1,
      speed: 1,
      theme: 'auto',
      autoScroll: true,
    },
  };

  function safeStorageGet(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function safeStorageSet(key, val) {
    try {
      window.localStorage.setItem(key, JSON.stringify(val));
    } catch {
      // Ignore storage quota or private-mode restrictions
    }
  }

  function showStatus(message, autoClearMs) {
    if (state.statusTimer) {
      clearTimeout(state.statusTimer);
      state.statusTimer = null;
    }
    el.status.textContent = message || '';
    if (message && autoClearMs) {
      state.statusTimer = setTimeout(function () {
        if (el.status.textContent === message) el.status.textContent = '';
      }, autoClearMs);
    }
  }

  function applyPrefs() {
    const step = FONT_STEPS[state.prefs.fontIdx] || FONT_STEPS[1];
    document.documentElement.style.setProperty('--reader-size', step.px + 'px');
    el.fontLabel.textContent = step.label;
    el.fontDec.disabled = state.prefs.fontIdx <= 0;
    el.fontInc.disabled = state.prefs.fontIdx >= FONT_STEPS.length - 1;

    if (state.prefs.theme === 'light' || state.prefs.theme === 'dark') {
      document.documentElement.setAttribute('data-theme', state.prefs.theme);
    } else {
      document.documentElement.removeAttribute('data-theme');
    }

    for (let i = 0; i < el.themeOpts.length; i++) {
      const btn = el.themeOpts[i];
      const active = btn.dataset.themeChoice === state.prefs.theme;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    for (let i = 0; i < el.autoScrollOpts.length; i++) {
      const btn = el.autoScrollOpts[i];
      const isOn = btn.dataset.autoscrollChoice === 'on';
      btn.setAttribute('aria-pressed', isOn === state.prefs.autoScroll ? 'true' : 'false');
    }

    el.speed.value = String(state.prefs.speed);
    applyPlaybackRate();
    updateJumpCurrentLabel();
    updateJumpCurrentVisibility();
  }

  function savePrefs() {
    safeStorageSet(PREFS_KEY, state.prefs);
  }

  function loadPrefs() {
    const saved = safeStorageGet(PREFS_KEY);
    if (!saved || typeof saved !== 'object') return;
    if (Number.isInteger(saved.fontIdx) && saved.fontIdx >= 0 && saved.fontIdx < FONT_STEPS.length) {
      state.prefs.fontIdx = saved.fontIdx;
    }
    if (typeof saved.speed === 'number' && saved.speed >= 0.5 && saved.speed <= 2.5) {
      state.prefs.speed = saved.speed;
    }
    if (saved.theme === 'auto' || saved.theme === 'light' || saved.theme === 'dark') {
      state.prefs.theme = saved.theme;
    }
    if (typeof saved.autoScroll === 'boolean') {
      state.prefs.autoScroll = saved.autoScroll;
    }
  }

  function getProgressMap() {
    const data = safeStorageGet(PROGRESS_KEY);
    return data && typeof data === 'object' ? data : {};
  }

  function saveCourseProgress(force) {
    if (!state.currentCourseId) return;
    const now = Date.now();
    if (!force && now - state.lastSavedAt < 1800) return;
    state.lastSavedAt = now;

    const map = getProgressMap();
    const audioTime = Number.isFinite(el.audio.currentTime) ? Math.floor(el.audio.currentTime * 10) / 10 : 0;
    map[state.currentCourseId] = {
      time: audioTime,
      scrollTop: Math.round(el.reader.scrollTop),
      updatedAt: now,
    };

    const keys = Object.keys(map);
    if (keys.length > MAX_SAVED_COURSES) {
      keys
        .sort(function (a, b) { return (map[a].updatedAt || 0) - (map[b].updatedAt || 0); })
        .slice(0, keys.length - MAX_SAVED_COURSES)
        .forEach(function (k) { delete map[k]; });
    }
    safeStorageSet(PROGRESS_KEY, map);
  }

  function applyPlaybackRate() {
    const rate = state.prefs.speed;
    if (!el.audio.src) return;
    if (el.audio.readyState >= 1) {
      try {
        el.audio.playbackRate = rate;
        el.audio.defaultPlaybackRate = rate;
      } catch {
        // Ignore transient Safari state errors
      }
    }
  }

  function setControlsEnabled(enabled) {
    el.playBtn.disabled = !enabled;
    el.seek.disabled = !enabled;
    el.backBtn.disabled = !enabled;
    el.forwardBtn.disabled = !enabled;
    const cues = el.article.querySelectorAll('.cue, .chapter-item-btn');
    for (let i = 0; i < cues.length; i++) {
      cues[i].disabled = !enabled;
    }
  }

  function paintTime(seconds) {
    const duration = Number.isFinite(el.audio.duration) && el.audio.duration > 0 ? el.audio.duration : 0;
    const clamped = duration > 0 ? Math.min(duration, Math.max(0, seconds)) : 0;
    el.timeNow.textContent = MD.formatTime(clamped);
    el.seek.value = String(clamped);
    el.seek.setAttribute('aria-valuetext', MD.formatTime(clamped));
    const pct = duration > 0 ? (100 * clamped) / duration : 0;
    el.seek.style.setProperty('--fill', pct.toFixed(3) + '%');
  }

  function paintPlayState() {
    const paused = el.audio.paused;
    el.playBtn.setAttribute('aria-label', paused ? '播放' : '暂停');
    el.playShape.setAttribute('d', paused ? PLAY_PATH : PAUSE_PATH);
    updateMediaSessionPosition();
  }

  /**
   * Compute target scrollTop placing the active highlighted paragraph slightly above
   * the vertical midpoint (~41% down the reading viewport), while keeping the top of
   * very tall blocks comfortably visible (~14% from top).
   */
  function getAutoScrollTargetTop(targetEl) {
    const readerRect = el.reader.getBoundingClientRect();
    const targetRect = targetEl.getBoundingClientRect();
    const elTop = targetRect.top - readerRect.top + el.reader.scrollTop;
    const h = readerRect.height;
    if (h <= 0) return el.reader.scrollTop;

    const anchorY = h * 0.41;
    const effectiveHalf = Math.min(targetRect.height, h * 0.54) / 2;
    let desired = elTop + effectiveHalf - anchorY;

    const topCap = elTop - h * 0.14;
    if (desired > topCap) {
      desired = topCap;
    }
    const maxScroll = Math.max(0, el.reader.scrollHeight - h);
    return Math.max(0, Math.min(maxScroll, desired));
  }

  function scrollActiveIntoView(instant) {
    if (state.activeCueIndex < 0 || !state.renderedCues[state.activeCueIndex]) return;
    const entry = state.renderedCues[state.activeCueIndex];
    const targetEl = entry.target || entry.section;
    if (!targetEl) return;

    const desired = getAutoScrollTargetTop(targetEl);
    const delta = Math.abs(el.reader.scrollTop - desired);
    if (delta < 4) {
      state.lastAutoScrollTarget = desired;
      updateJumpCurrentVisibility();
      return;
    }

    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const useSmooth = !instant && !reduceMotion;

    state.lastAutoScrollTarget = desired;
    state.programmaticScrollUntil = Date.now() + (useSmooth ? 900 : 180);
    try {
      el.reader.scrollTo({ top: desired, behavior: useSmooth ? 'smooth' : 'auto' });
    } catch {
      el.reader.scrollTop = desired;
    }
    updateJumpCurrentVisibility();
  }

  function pauseAutoFollow() {
    if (!state.prefs.autoScroll || state.followPaused) return;
    state.followPaused = true;
    updateJumpCurrentLabel();
    updateJumpCurrentVisibility();
  }

  function updateJumpCurrentLabel() {
    if (state.activeCueIndex < 0 || !state.renderedCues[state.activeCueIndex]) return;
    const activeCue = state.renderedCues[state.activeCueIndex].cue;
    const timeLabel = MD.formatTime(activeCue.startMs / 1000);
    const label = activeCue.isParagraph
      ? timeLabel
      : (activeCue.chapter || activeCue.heading || timeLabel);
    if (state.prefs.autoScroll && state.followPaused) {
      el.jumpCurrentLabel.textContent = '继续跟随 · ' + label;
    } else {
      el.jumpCurrentLabel.textContent = '回到正在播放 · ' + label;
    }
  }

  function updateJumpCurrentVisibility() {
    if (state.activeCueIndex < 0 || !state.renderedCues[state.activeCueIndex]) {
      el.jumpCurrentBtn.hidden = true;
      return;
    }
    if (el.audio.paused && (el.audio.currentTime || 0) < 1 && !state.followPaused) {
      el.jumpCurrentBtn.hidden = true;
      return;
    }
    const entry = state.renderedCues[state.activeCueIndex];
    const targetEl = entry.target || entry.section;
    const readerRect = el.reader.getBoundingClientRect();
    const targetRect = targetEl.getBoundingClientRect();
    const inView = targetRect.bottom > readerRect.top + 48 && targetRect.top < readerRect.bottom - 48;

    if (state.prefs.autoScroll && state.followPaused) {
      // Show resume button whenever user manually paused follow (even if paragraph is partially visible)
      const desired = getAutoScrollTargetTop(targetEl);
      const drifted = Math.abs(el.reader.scrollTop - desired) > 48;
      el.jumpCurrentBtn.hidden = !drifted && inView;
    } else {
      el.jumpCurrentBtn.hidden = inView;
    }
  }

  function updateActiveCue(currentSeconds, options) {
    const opts = options || {};
    if (!state.renderedCues.length) {
      state.activeCueIndex = -1;
      el.jumpCurrentBtn.hidden = true;
      return;
    }

    const ms = currentSeconds * 1000 + 120;
    let activeIdx = 0;
    for (let i = 0; i < state.renderedCues.length; i++) {
      if (state.renderedCues[i].cue.startMs <= ms) {
        activeIdx = i;
      } else {
        break;
      }
    }

    const changed = activeIdx !== state.activeCueIndex;
    if (changed) {
      if (state.activeCueIndex >= 0 && state.renderedCues[state.activeCueIndex]) {
        const prev = state.renderedCues[state.activeCueIndex];
        prev.button.classList.remove('is-active');
        if (prev.target && prev.target !== prev.section) {
          prev.target.classList.remove('is-active-para');
        }
      }

      state.activeCueIndex = activeIdx;
      const cur = state.renderedCues[activeIdx];
      cur.button.classList.add('is-active');
      if (cur.target && cur.target !== cur.section) {
        cur.target.classList.add('is-active-para');
      }
      updateJumpCurrentLabel();
    }

    const shouldFollow =
      opts.forceScroll ||
      (state.prefs.autoScroll &&
        !state.followPaused &&
        (opts.allowAutoScroll || (changed && !el.audio.paused)));

    if (shouldFollow) {
      scrollActiveIntoView(Boolean(opts.instant));
    } else {
      updateJumpCurrentVisibility();
    }
  }

  function seekTo(seconds, shouldPlay, scrollOpts) {
    const target = Math.max(0, Number(seconds) || 0);
    if (!el.audio.src) return;

    if (el.audio.readyState < 1 || !Number.isFinite(el.audio.duration)) {
      state.pendingSeek = target;
      if (shouldPlay) {
        state.pendingAutoplay = true;
        startPlayback();
      }
      return;
    }

    const clamped = Math.min(el.audio.duration, target);
    try {
      el.audio.currentTime = clamped;
    } catch {
      state.pendingSeek = clamped;
    }
    paintTime(clamped);
    updateActiveCue(clamped, scrollOpts || { allowAutoScroll: state.prefs.autoScroll && !state.followPaused });
    saveCourseProgress(true);
    if (shouldPlay && el.audio.paused) {
      startPlayback();
    }
  }

  function startPlayback() {
    if (!el.audio.src) return;
    applyPlaybackRate();
    const promise = el.audio.play();
    if (promise && typeof promise.catch === 'function') {
      promise.catch(function () {
        showStatus('请再点一次播放键开始收听。', 4000);
      });
    }
  }

  function updateMediaSession(title) {
    if (!('mediaSession' in navigator)) return;
    try {
      if (typeof MediaMetadata !== 'undefined') {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: title || '课程音频',
          artist: '懂王AI',
          album: 'Course Player',
        });
      }
      navigator.mediaSession.setActionHandler('play', function () { startPlayback(); });
      navigator.mediaSession.setActionHandler('pause', function () { el.audio.pause(); });
      navigator.mediaSession.setActionHandler('seekbackward', function (details) {
        const offset = (details && details.seekOffset) || 10;
        seekTo((el.audio.currentTime || 0) - offset, false);
      });
      navigator.mediaSession.setActionHandler('seekforward', function (details) {
        const offset = (details && details.seekOffset) || 10;
        seekTo((el.audio.currentTime || 0) + offset, false);
      });
      navigator.mediaSession.setActionHandler('seekto', function (details) {
        if (details && typeof details.seekTime === 'number') {
          seekTo(details.seekTime, false);
        }
      });
    } catch {
      // Some browsers restrict subset of MediaSession handlers
    }
  }

  function updateMediaSessionPosition() {
    if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
    if (!Number.isFinite(el.audio.duration) || el.audio.duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: el.audio.duration,
        playbackRate: el.audio.playbackRate || 1,
        position: Math.min(el.audio.duration, Math.max(0, el.audio.currentTime || 0)),
      });
    } catch {
      // Ignore invalid position states during rapid seeks
    }
  }

  function revokeCurrentBlob() {
    if (state.blobUrl) {
      URL.revokeObjectURL(state.blobUrl);
      state.blobUrl = null;
    }
  }

  function buildCourseId(file, title) {
    return [file.name || 'course', file.size || 0, title || ''].join('::');
  }

  function renderCurrentTranscript(audioDurationMs) {
    state.activeCueIndex = -1;
    state.renderedCues = MD.renderLesson(el.article, {
      text: state.currentText,
      courseMeta: state.currentCourseMeta,
      chapters: (state.currentMeta && state.currentMeta.chapters) || [],
      audioDurationMs: audioDurationMs || null,
      onJump: function (sec) {
        state.followPaused = false;
        seekTo(sec, true, { allowAutoScroll: state.prefs.autoScroll });
      },
      onAttachTranscript: function () {
        el.transcriptInput.click();
      },
    });
  }

  function checkNeedsDurationReflow(text, courseMeta, chapters) {
    if (!text || !text.trim()) return false;
    const hasEmbeddedParagraphs =
      courseMeta && Array.isArray(courseMeta.paragraphCues) && courseMeta.paragraphCues.length > 0;
    if (hasEmbeddedParagraphs) return false;
    const cues = (courseMeta && Array.isArray(courseMeta.cues) && courseMeta.cues.length)
      ? courseMeta.cues
      : chapters || [];
    if (!cues.length) return true;
    const last = cues[cues.length - 1];
    return !last || last.endMs == null || last.endMs <= last.startMs;
  }

  async function loadCourse(mp3File, externalTranscriptFile) {
    saveCourseProgress(true);
    el.audio.pause();
    revokeCurrentBlob();
    showStatus('正在读取课程信息…');

    let meta;
    try {
      meta = await ID3.parseFile(mp3File);
    } catch {
      meta = { hasTag: false, title: '', transcript: '', courseMeta: null, chapters: [] };
    }

    let text = meta.transcript || '';
    let courseMeta = meta.courseMeta;
    if (externalTranscriptFile) {
      try {
        text = await externalTranscriptFile.text();
        if (text !== meta.transcript) {
          courseMeta = null;
        }
      } catch {
        showStatus('无法读取外部讲稿文件，请重试。', 5000);
      }
    }

    const fallbackTitle = mp3File.name.replace(/\.mp3$/i, '');
    const title = (meta.title || fallbackTitle || '课程音频').trim();

    state.currentFile = mp3File;
    state.currentMeta = meta;
    state.currentText = text;
    state.currentCourseMeta = courseMeta;
    state.currentTitle = title;
    state.currentCourseId = buildCourseId(mp3File, title);
    state.needsDurationReflow = checkNeedsDurationReflow(text, courseMeta, meta.chapters);
    state.activeCueIndex = -1;
    state.pendingSeek = null;
    state.pendingAutoplay = false;
    state.followPaused = false;
    state.lastAutoScrollTarget = null;

    el.title.textContent = title;
    el.title.title = title;
    document.title = title + ' · 听课';

    renderCurrentTranscript(null);

    // Restore reading scroll position if this exact course was opened previously
    const savedProgress = getProgressMap()[state.currentCourseId];
    state.programmaticScrollUntil = Date.now() + 250;
    if (savedProgress && typeof savedProgress.scrollTop === 'number' && savedProgress.scrollTop > 0) {
      el.reader.scrollTop = savedProgress.scrollTop;
    } else {
      el.reader.scrollTop = 0;
    }

    if (savedProgress && typeof savedProgress.time === 'number' && savedProgress.time > 2) {
      state.pendingSeek = savedProgress.time;
    }

    setControlsEnabled(false);
    paintTime(0);
    el.timeTotal.textContent = '00:00';
    paintPlayState();

    // Explicit audio/mpeg MIME type prevents iOS Safari from rejecting local Blob URLs
    const audioBlob = new Blob([mp3File], { type: 'audio/mpeg' });
    state.blobUrl = URL.createObjectURL(audioBlob);
    el.audio.src = state.blobUrl;
    el.audio.load();
    updateMediaSession(title);
    showStatus('');
  }

  async function attachTranscriptToCurrentAudio(transcriptFile) {
    if (!state.currentFile || !state.currentMeta) {
      showStatus('请先打开课程 MP3，再加载讲稿。', 4000);
      return;
    }
    try {
      const text = await transcriptFile.text();
      state.currentText = text;
      state.currentCourseMeta = null;
      const durationMs =
        Number.isFinite(el.audio.duration) && el.audio.duration > 0
          ? Math.round(el.audio.duration * 1000)
          : null;
      state.needsDurationReflow = !durationMs;
      state.followPaused = false;

      renderCurrentTranscript(durationMs);
      setControlsEnabled(el.audio.readyState >= 1);
      state.programmaticScrollUntil = Date.now() + 200;
      el.reader.scrollTop = 0;
      updateActiveCue(el.audio.currentTime || 0, { allowAutoScroll: false });
      showStatus('已加载讲稿：' + transcriptFile.name, 3000);
    } catch {
      showStatus('无法读取讲稿文件。', 4000);
    }
  }

  async function handlePickedFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    const mp3 = files.find(function (f) {
      return /\.mp3$/i.test(f.name) || f.type === 'audio/mpeg' || f.type === 'audio/mp3';
    });
    const transcript = files.find(function (f) {
      return /\.(?:md|markdown|txt)$/i.test(f.name) || f.type === 'text/plain' || f.type === 'text/markdown';
    });

    if (mp3) {
      await loadCourse(mp3, transcript || null);
      return;
    }
    if (transcript && state.currentFile) {
      await attachTranscriptToCurrentAudio(transcript);
      return;
    }
    showStatus('请选择课程 MP3（也可同时选择配套的 .md 或 .txt 讲稿）。', 5000);
  }

  function togglePrefsPanel(forceOpen) {
    const open = typeof forceOpen === 'boolean' ? forceOpen : el.prefsPanel.hidden;
    el.prefsPanel.hidden = !open;
    el.prefsBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  // Audio events
  el.audio.addEventListener('loadedmetadata', function () {
    const duration = Number.isFinite(el.audio.duration) ? el.audio.duration : 0;
    el.seek.max = String(duration > 0 ? duration : 1);
    el.timeTotal.textContent = MD.formatTime(duration);

    if (state.needsDurationReflow && duration > 0) {
      const prevScroll = el.reader.scrollTop;
      state.needsDurationReflow = false;
      renderCurrentTranscript(Math.round(duration * 1000));
      state.programmaticScrollUntil = Date.now() + 200;
      el.reader.scrollTop = prevScroll;
    }

    setControlsEnabled(true);
    applyPlaybackRate();

    if (state.pendingSeek !== null) {
      const target = Math.min(duration, Math.max(0, state.pendingSeek));
      const autoplay = state.pendingAutoplay;
      state.pendingSeek = null;
      state.pendingAutoplay = false;
      try {
        el.audio.currentTime = target;
      } catch {
        // Ignore if browser defers seek
      }
      paintTime(target);
      updateActiveCue(target, { allowAutoScroll: autoplay && state.prefs.autoScroll });
      if (!autoplay && target > 2) {
        showStatus('已恢复上次进度 ' + MD.formatTime(target), 3000);
      }
      if (autoplay && el.audio.paused) {
        startPlayback();
      }
    } else {
      paintTime(el.audio.currentTime || 0);
      updateActiveCue(el.audio.currentTime || 0, { allowAutoScroll: false });
    }
    updateMediaSessionPosition();
  });

  el.audio.addEventListener('canplay', function () {
    applyPlaybackRate();
  });

  el.audio.addEventListener('timeupdate', function () {
    if (state.isScrubbing) return;
    const t = el.audio.currentTime || 0;
    paintTime(t);
    updateActiveCue(t);
    saveCourseProgress(false);
  });

  el.audio.addEventListener('seeked', function () {
    const t = el.audio.currentTime || 0;
    paintTime(t);
    updateActiveCue(t, { allowAutoScroll: state.prefs.autoScroll && !state.followPaused });
    applyPlaybackRate();
    updateMediaSessionPosition();
  });

  el.audio.addEventListener('play', function () {
    applyPlaybackRate();
    paintPlayState();
    if (state.prefs.autoScroll && !state.followPaused) {
      scrollActiveIntoView(false);
    }
  });

  el.audio.addEventListener('pause', function () {
    paintPlayState();
    saveCourseProgress(true);
  });

  el.audio.addEventListener('ended', function () {
    paintPlayState();
    saveCourseProgress(true);
  });

  el.audio.addEventListener('error', function () {
    setControlsEnabled(false);
    showStatus('无法解码这份音频，请重新选择有效的 MP3 文件。');
  });

  // Playback controls
  el.playBtn.addEventListener('click', function () {
    if (el.audio.paused) startPlayback();
    else el.audio.pause();
  });

  el.backBtn.addEventListener('click', function () {
    seekTo((el.audio.currentTime || 0) - 10, false);
  });

  el.forwardBtn.addEventListener('click', function () {
    seekTo((el.audio.currentTime || 0) + 10, false);
  });

  // iOS-friendly scrubber: live visual update during drag, throttled/commit seek
  el.seek.addEventListener('pointerdown', function () { state.isScrubbing = true; });
  el.seek.addEventListener('touchstart', function () { state.isScrubbing = true; }, { passive: true });
  el.seek.addEventListener('mousedown', function () { state.isScrubbing = true; });

  el.seek.addEventListener('input', function () {
    const val = Number(el.seek.value) || 0;
    paintTime(val);
    updateActiveCue(val, { allowAutoScroll: false });
    const now = Date.now();
    if (!state.isScrubbing || now - state.lastScrubCommit >= 140) {
      state.lastScrubCommit = now;
      if (el.audio.readyState >= 1) {
        try {
          el.audio.currentTime = Math.min(el.audio.duration || val, Math.max(0, val));
        } catch {
          // Will commit on change
        }
      }
    }
  });

  function finishScrub() {
    if (!state.isScrubbing) return;
    state.isScrubbing = false;
    seekTo(Number(el.seek.value) || 0, false);
  }

  el.seek.addEventListener('change', function () {
    state.isScrubbing = false;
    seekTo(Number(el.seek.value) || 0, false);
  });
  el.seek.addEventListener('pointerup', finishScrub);
  el.seek.addEventListener('touchend', finishScrub);
  el.seek.addEventListener('pointercancel', finishScrub);

  el.speed.addEventListener('change', function () {
    state.prefs.speed = Number(el.speed.value) || 1;
    applyPlaybackRate();
    savePrefs();
  });

  // Appearance & auto-scroll popover
  el.prefsBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    togglePrefsPanel();
  });

  el.prefsPanel.addEventListener('click', function (e) {
    e.stopPropagation();
  });

  document.addEventListener('click', function () {
    if (!el.prefsPanel.hidden) togglePrefsPanel(false);
  });

  el.fontDec.addEventListener('click', function () {
    if (state.prefs.fontIdx > 0) {
      state.prefs.fontIdx--;
      applyPrefs();
      savePrefs();
    }
  });

  el.fontInc.addEventListener('click', function () {
    if (state.prefs.fontIdx < FONT_STEPS.length - 1) {
      state.prefs.fontIdx++;
      applyPrefs();
      savePrefs();
    }
  });

  for (let i = 0; i < el.themeOpts.length; i++) {
    el.themeOpts[i].addEventListener('click', function (e) {
      state.prefs.theme = e.currentTarget.dataset.themeChoice || 'auto';
      applyPrefs();
      savePrefs();
    });
  }

  for (let i = 0; i < el.autoScrollOpts.length; i++) {
    el.autoScrollOpts[i].addEventListener('click', function (e) {
      const enabled = e.currentTarget.dataset.autoscrollChoice === 'on';
      state.prefs.autoScroll = enabled;
      state.followPaused = false;
      applyPrefs();
      savePrefs();
      if (enabled && state.activeCueIndex >= 0) {
        scrollActiveIntoView(false);
      }
    });
  }

  // Detect manual user scrolling so auto-scroll never fights the user
  el.reader.addEventListener('wheel', function () {
    if (!el.audio.paused && state.prefs.autoScroll) {
      pauseAutoFollow();
    }
  }, { passive: true });

  el.reader.addEventListener('touchstart', function (e) {
    if (e.touches && e.touches.length) {
      state.touchStartY = e.touches[0].clientY;
    }
  }, { passive: true });

  el.reader.addEventListener('touchmove', function (e) {
    if (state.touchStartY !== null && e.touches && e.touches.length) {
      if (Math.abs(e.touches[0].clientY - state.touchStartY) > 6) {
        if (!el.audio.paused && state.prefs.autoScroll) {
          pauseAutoFollow();
        }
      }
    }
  }, { passive: true });

  el.reader.addEventListener('touchend', function () {
    state.touchStartY = null;
  }, { passive: true });

  el.reader.addEventListener('scroll', function () {
    if (
      Date.now() > state.programmaticScrollUntil &&
      !el.audio.paused &&
      state.prefs.autoScroll &&
      !state.followPaused &&
      state.lastAutoScrollTarget !== null &&
      Math.abs(el.reader.scrollTop - state.lastAutoScrollTarget) > 36
    ) {
      pauseAutoFollow();
    }
    updateJumpCurrentVisibility();
    saveCourseProgress(false);
  }, { passive: true });

  el.jumpCurrentBtn.addEventListener('click', function () {
    if (state.activeCueIndex < 0 || !state.renderedCues[state.activeCueIndex]) return;
    state.followPaused = false;
    updateJumpCurrentLabel();
    scrollActiveIntoView(false);
  });

  // File pickers
  el.openBtn.addEventListener('click', function () {
    togglePrefsPanel(false);
    el.fileInput.click();
  });

  if (el.welcomeOpenBtn) {
    el.welcomeOpenBtn.addEventListener('click', function () {
      el.fileInput.click();
    });
  }

  el.fileInput.addEventListener('change', function (e) {
    const files = e.target.files;
    handlePickedFiles(files).finally(function () {
      e.target.value = '';
    });
  });

  el.transcriptInput.addEventListener('change', function (e) {
    const file = e.target.files && e.target.files[0];
    if (file) {
      attachTranscriptToCurrentAudio(file).finally(function () {
        e.target.value = '';
      });
    }
  });

  // Desktop drag and drop
  let dragDepth = 0;
  window.addEventListener('dragenter', function (e) {
    e.preventDefault();
    dragDepth++;
    el.dropOverlay.hidden = false;
  });
  window.addEventListener('dragover', function (e) {
    e.preventDefault();
  });
  window.addEventListener('dragleave', function () {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) el.dropOverlay.hidden = true;
  });
  window.addEventListener('drop', function (e) {
    e.preventDefault();
    dragDepth = 0;
    el.dropOverlay.hidden = true;
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
      handlePickedFiles(e.dataTransfer.files);
    }
  });

  // Keyboard shortcuts (ignored inside form controls)
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !el.prefsPanel.hidden) {
      togglePrefsPanel(false);
      return;
    }
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === ' ' && !el.playBtn.disabled) {
      e.preventDefault();
      if (el.audio.paused) startPlayback();
      else el.audio.pause();
    } else if ((e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J') && !el.backBtn.disabled) {
      e.preventDefault();
      seekTo((el.audio.currentTime || 0) - 10, false);
    } else if ((e.key === 'ArrowRight' || e.key === 'l' || e.key === 'L') && !el.forwardBtn.disabled) {
      e.preventDefault();
      seekTo((el.audio.currentTime || 0) + 10, false);
    } else if (e.key === '[') {
      const idx = Math.max(0, el.speed.selectedIndex - 1);
      el.speed.selectedIndex = idx;
      el.speed.dispatchEvent(new Event('change'));
    } else if (e.key === ']') {
      const idx = Math.min(el.speed.options.length - 1, el.speed.selectedIndex + 1);
      el.speed.selectedIndex = idx;
      el.speed.dispatchEvent(new Event('change'));
    } else if (e.key === '-') {
      el.fontDec.click();
    } else if (e.key === '=' || e.key === '+') {
      el.fontInc.click();
    } else if ((e.key === 'g' || e.key === 'G') && state.activeCueIndex >= 0) {
      state.followPaused = false;
      updateJumpCurrentLabel();
      scrollActiveIntoView(false);
    } else if (
      (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'PageUp' || e.key === 'PageDown') &&
      !el.audio.paused &&
      state.prefs.autoScroll
    ) {
      pauseAutoFollow();
    }
  });

  window.addEventListener('pagehide', function () {
    saveCourseProgress(true);
    revokeCurrentBlob();
  });

  // Register lightweight app-shell service worker only on HTTP(S) origins
  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(function () {
      // Service worker is optional; player works identically without it
    });
  }

  loadPrefs();
  applyPrefs();
})(window);

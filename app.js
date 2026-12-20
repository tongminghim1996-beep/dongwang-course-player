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
    currentTitle: '',
    renderedCues: [],
    activeCueIndex: -1,
    isScrubbing: false,
    pendingSeek: null,
    pendingAutoplay: false,
    lastScrubCommit: 0,
    lastSavedAt: 0,
    statusTimer: null,
    prefs: {
      fontIdx: 1,
      speed: 1,
      theme: 'auto',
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

    el.speed.value = String(state.prefs.speed);
    applyPlaybackRate();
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

  function updateActiveChapter(currentSeconds) {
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

    if (activeIdx !== state.activeCueIndex) {
      state.activeCueIndex = activeIdx;
      for (let i = 0; i < state.renderedCues.length; i++) {
        state.renderedCues[i].button.classList.toggle('is-active', i === activeIdx);
      }
      const activeCue = state.renderedCues[activeIdx].cue;
      const label = activeCue.chapter || activeCue.heading || MD.formatTime(activeCue.startMs / 1000);
      el.jumpCurrentLabel.textContent = '回到正在播放 · ' + label;
    }

    updateJumpCurrentVisibility();
  }

  function updateJumpCurrentVisibility() {
    if (state.activeCueIndex < 0 || !state.renderedCues[state.activeCueIndex]) {
      el.jumpCurrentBtn.hidden = true;
      return;
    }
    if (el.audio.paused && (el.audio.currentTime || 0) < 1) {
      el.jumpCurrentBtn.hidden = true;
      return;
    }
    const targetEl = state.renderedCues[state.activeCueIndex].section;
    const readerRect = el.reader.getBoundingClientRect();
    const targetRect = targetEl.getBoundingClientRect();
    const inView = targetRect.bottom > readerRect.top + 48 && targetRect.top < readerRect.bottom - 48;
    el.jumpCurrentBtn.hidden = inView;
  }

  function seekTo(seconds, shouldPlay) {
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
    updateActiveChapter(clamped);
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
        // External text supersedes embedded line-anchor map unless it's identical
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
    state.currentTitle = title;
    state.currentCourseId = buildCourseId(mp3File, title);
    state.activeCueIndex = -1;
    state.pendingSeek = null;
    state.pendingAutoplay = false;

    el.title.textContent = title;
    el.title.title = title;
    document.title = title + ' · 听课';

    state.renderedCues = MD.renderLesson(el.article, {
      text: text,
      courseMeta: courseMeta,
      chapters: meta.chapters,
      onJump: function (sec) {
        seekTo(sec, true);
      },
      onAttachTranscript: function () {
        el.transcriptInput.click();
      },
    });

    // Restore reading scroll position if this exact course was opened previously
    const savedProgress = getProgressMap()[state.currentCourseId];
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
      state.renderedCues = MD.renderLesson(el.article, {
        text: text,
        courseMeta: null,
        chapters: state.currentMeta.chapters || [],
        onJump: function (sec) {
          seekTo(sec, true);
        },
        onAttachTranscript: function () {
          el.transcriptInput.click();
        },
      });
      setControlsEnabled(el.audio.readyState >= 1);
      el.reader.scrollTop = 0;
      state.activeCueIndex = -1;
      updateActiveChapter(el.audio.currentTime || 0);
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
      updateActiveChapter(target);
      if (!autoplay && target > 2) {
        showStatus('已恢复上次进度 ' + MD.formatTime(target), 3000);
      }
      if (autoplay && el.audio.paused) {
        startPlayback();
      }
    } else {
      paintTime(el.audio.currentTime || 0);
      updateActiveChapter(el.audio.currentTime || 0);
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
    updateActiveChapter(t);
    saveCourseProgress(false);
  });

  el.audio.addEventListener('seeked', function () {
    const t = el.audio.currentTime || 0;
    paintTime(t);
    updateActiveChapter(t);
    applyPlaybackRate();
    updateMediaSessionPosition();
  });

  el.audio.addEventListener('play', function () {
    applyPlaybackRate();
    paintPlayState();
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

  // Playback controls (never touch reader.scrollTop)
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

  // Appearance popover (font size + light/dark mode)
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

  // Reader scroll tracking (updates "return to current chapter" pill + persists scroll position)
  el.reader.addEventListener('scroll', function () {
    updateJumpCurrentVisibility();
    saveCourseProgress(false);
  }, { passive: true });

  el.jumpCurrentBtn.addEventListener('click', function () {
    if (state.activeCueIndex < 0 || !state.renderedCues[state.activeCueIndex]) return;
    const target = state.renderedCues[state.activeCueIndex].section;
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    } else if ((e.key === 'g' || e.key === 'G') && !el.jumpCurrentBtn.hidden) {
      el.jumpCurrentBtn.click();
    }
  });

  window.addEventListener('pagehide', function () {
    saveCourseProgress(true);
    revokeCurrentBlob();
  });

  // Register lightweight app-shell service worker only on HTTP(S) origins
  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(function () {
      // Service worker is optional; player works identically without it
    });
  }

  loadPrefs();
  applyPrefs();
})(window);

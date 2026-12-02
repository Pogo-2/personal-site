// Background nature ambience.
//
// - Streams a 15-minute loop (static/audio/glencoe.*). The browser buffers
//   only a little at a time; the file is never held in memory whole.
// - Sound is on by default and tries to start as soon as the page loads,
//   with a slow fade-in. Browsers often block that until the visitor
//   interacts, in which case it starts on the first click, tap or key press.
// - Two audio elements take turns and crossfade at the loop point, so there
//   is no gap or click when the loop wraps around.
// - A toggle button turns it on and off, and a slider (shown on hover) sets
//   the volume. Both are remembered.

const SOURCES = [
  { src: 'audio/glencoe.webm', type: 'audio/webm; codecs="opus"' },
  { src: 'audio/glencoe.m4a', type: 'audio/mp4; codecs="mp4a.40.2"' },
];
const DEFAULT_VOLUME = 0.2; // 0..1, used until the visitor picks their own
const FADE_IN = 4; // seconds
const CROSSFADE = 5; // seconds of overlap at the loop point
const STORAGE_KEY = 'ambience';
const VOLUME_KEY = 'ambience-volume';

export function initAmbience(button, slider) {
  const probe = document.createElement('audio');
  const source = SOURCES.find((s) => probe.canPlayType(s.type)) ?? SOURCES[SOURCES.length - 1];

  let enabled = localStorage.getItem(STORAGE_KEY) !== 'off';
  const saved = parseFloat(localStorage.getItem(VOLUME_KEY));
  let volume = Number.isFinite(saved) ? Math.min(Math.max(saved, 0), 1) : DEFAULT_VOLUME;
  slider.value = String(Math.round(volume * 100));
  const control = button.parentElement; // button + slider
  let ctx = null; // AudioContext, created on the first user gesture
  let master = null;
  const players = []; // [{ el, gain }]
  let active = 0;
  let crossfading = false;
  let started = false;

  const render = () => {
    button.setAttribute('aria-pressed', String(enabled));
    button.setAttribute('aria-label', enabled ? 'Mute nature sounds' : 'Play nature sounds');
    button.classList.toggle('off', !enabled);
    control.classList.toggle('off', !enabled);
  };
  render();

  function setup() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    for (let i = 0; i < 2; i++) {
      const el = new Audio();
      el.src = source.src;
      el.preload = i === 0 ? 'auto' : 'metadata';
      el.crossOrigin = 'anonymous';
      // Routed through Web Audio so volume works everywhere (iOS ignores
      // element.volume) and crossfades are sample-accurate.
      const gain = ctx.createGain();
      gain.gain.value = i === 0 ? 1 : 0;
      ctx.createMediaElementSource(el).connect(gain).connect(master);
      el.addEventListener('timeupdate', () => maybeCrossfade(i));
      // Status marker, handy for debugging and automated checks.
      el.addEventListener('playing', () => { document.body.dataset.ambience = 'playing'; });
      el.addEventListener('error', () => { document.body.dataset.ambience = 'error'; });
      players.push({ el, gain });
    }
    // ?debug exposes the players, e.g. to jump near the loop point and
    // check the crossfade without waiting ten minutes.
    if (new URLSearchParams(location.search).has('debug')) {
      window.__ambience = { players, get active() { return active; } };
    }
  }

  // Near the end of the playing copy, start the other from the top and
  // crossfade with equal-power curves (no dip in loudness for noise-like audio).
  function maybeCrossfade(i) {
    if (i !== active || crossfading) return;
    const cur = players[i];
    const { duration, currentTime } = cur.el;
    if (!Number.isFinite(duration) || currentTime < duration - CROSSFADE) return;

    crossfading = true;
    const next = players[1 - i];
    next.el.currentTime = 0;
    next.el.play().catch(() => {});
    const now = ctx.currentTime;
    const steps = 64;
    const fadeIn = new Float32Array(steps);
    const fadeOut = new Float32Array(steps);
    for (let k = 0; k < steps; k++) {
      const t = k / (steps - 1);
      fadeIn[k] = Math.sin((t * Math.PI) / 2);
      fadeOut[k] = Math.cos((t * Math.PI) / 2);
    }
    next.gain.gain.cancelScheduledValues(now);
    cur.gain.gain.cancelScheduledValues(now);
    next.gain.gain.setValueCurveAtTime(fadeIn, now, CROSSFADE);
    cur.gain.gain.setValueCurveAtTime(fadeOut, now, CROSSFADE);
    setTimeout(() => {
      cur.el.pause();
      active = 1 - i;
      crossfading = false;
    }, CROSSFADE * 1000 + 100);
  }

  function rampMaster(target, seconds) {
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.linearRampToValueAtTime(target, now + seconds);
  }

  function play() {
    if (!ctx) setup();
    ctx.resume();
    players[active].el.play().catch((e) => console.warn('ambience: playback blocked or failed:', e.message));
    rampMaster(volume, FADE_IN);
    started = true;
  }

  function stop() {
    if (!ctx) return;
    rampMaster(0, 0.8);
    setTimeout(() => {
      if (!enabled) players.forEach((p) => p.el.pause());
    }, 900);
  }

  // Start on the first interaction anywhere (except the toggle itself,
  // which handles its own click).
  const firstGesture = (e) => {
    if (control.contains(e.target)) return;
    window.removeEventListener('pointerdown', firstGesture, true);
    window.removeEventListener('keydown', firstGesture, true);
    if (enabled && !started) play();
  };
  window.addEventListener('pointerdown', firstGesture, true);
  window.addEventListener('keydown', firstGesture, true);

  button.addEventListener('click', () => {
    enabled = !enabled;
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
    render();
    if (enabled) play();
    else stop();
  });

  slider.addEventListener('input', () => {
    volume = Number(slider.value) / 100;
    localStorage.setItem(VOLUME_KEY, String(volume));
    if (!enabled && volume > 0) {
      // Turning the volume up switches sound back on.
      enabled = true;
      localStorage.setItem(STORAGE_KEY, 'on');
      render();
    }
    if (enabled && !started) play();
    else if (ctx) rampMaster(volume, 0.08);
  });

  // Go quiet while the tab is in the background.
  document.addEventListener('visibilitychange', () => {
    if (!ctx || !started) return;
    if (document.hidden) ctx.suspend();
    else if (enabled) ctx.resume();
  });

  // Try to start straight away. Browsers allow this for some visitors (for
  // example returning ones, or when the site is set to "allow sound");
  // otherwise it's blocked, and the first click or key press starts it.
  async function tryAutoplay() {
    if (!enabled || started) return;
    if (!ctx) setup();
    const el = players[active].el;
    try {
      await el.play();
      // resume() can stay pending forever when blocked, so don't wait long.
      await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 400))]);
    } catch {
      // Blocked: fall through and wait for an interaction.
    }
    if (ctx.state === 'running' && !el.paused) {
      rampMaster(volume, FADE_IN);
      started = true;
    } else {
      el.pause(); // don't play silently into a suspended context
    }
  }
  tryAutoplay();
}

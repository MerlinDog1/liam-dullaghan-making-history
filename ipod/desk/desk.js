/* The entry point itself is loaded only after the desktop media query matches. */
(() => {
  'use strict';
  const media = matchMedia('(min-width: 1024px) and (min-aspect-ratio: 4/3) and (hover: hover)');
  const script = document.currentScript;
  const base = new URL('./images/', script.src);
  const scene = document.querySelector('.desk-scene');
  const device = document.querySelector('.stage > .ipod');
  if (!scene || !device) return;
  let mounted = false;
  let world;
  let svg;
  let frame;
  let resizeObserver;
  // 2560x1440 scene space. Where the photographed earbud lead hands over to the drawn one.
  const LEAD_START = {x: 1190, y: 228};
  const LEAD_DIRECTION = {x: .658, y: .753};
  const PLUG_LENGTH = 58;
  const asset = name => new URL(name, base).href;
  const picture = (name, width, height) => `<picture><source type="image/webp" srcset="${asset(`${name}-${width}.webp`)}"><img src="${asset(`${name}-${width}.jpg`)}" width="${width}" height="${height}" alt="" decoding="sync" draggable="false"></picture>`;

  function devicePoint(xRatio, yRatio) {
    const rect = device.getBoundingClientRect();
    const style = getComputedStyle(device);
    const width = device.offsetWidth;
    const height = device.offsetHeight;
    const origin = style.transformOrigin.split(' ').map(Number.parseFloat);
    const matrix = new DOMMatrix(style.transform === 'none' ? undefined : style.transform);
    const transform = (x, y) => {
      const p = matrix.transformPoint(new DOMPoint(x - origin[0], y - origin[1]));
      return {x: p.x + origin[0], y: p.y + origin[1]};
    };
    const corners = [transform(0, 0), transform(width, 0), transform(0, height), transform(width, height)];
    const point = transform(width * xRatio, height * yRatio);
    return {
      x: rect.left + point.x - Math.min(...corners.map(p => p.x)),
      y: rect.top + point.y - Math.min(...corners.map(p => p.y)),
      angle: Math.atan2(matrix.b, matrix.a) * 180 / Math.PI,
    };
  }

  function fitCable() {
    frame = undefined;
    if (!mounted) return;
    const rect = world.getBoundingClientRect();
    // 5th-gen jack is towards the left on the top edge. Integration may tune
    // this variable without changing or querying any internal device elements.
    const configured = parseFloat(getComputedStyle(device).getPropertyValue('--desk-jack-x'));
    const jack = devicePoint(Number.isFinite(configured) ? configured : .16, .003);
    const x = (jack.x - rect.left) / rect.width * 2560;
    const y = (jack.y - rect.top) / rect.height * 1440;
    const radians = jack.angle * Math.PI / 180;
    const up = {x: Math.sin(radians), y: -Math.cos(radians)};
    const plugTop = {x: x + up.x * PLUG_LENGTH, y: y + up.y * PLUG_LENGTH};
    // The drawn lead takes over from the photographed one (trimmed below this
    // point by source/trim_lead.py), leaves along its direction, and bends
    // to run straight into the plug.
    const start = LEAD_START, along = LEAD_DIRECTION;
    const path = `M ${start.x} ${start.y} C ${start.x + along.x * 38} ${start.y + along.y * 38}, ${plugTop.x + up.x * 46} ${plugTop.y + up.y * 46}, ${plugTop.x} ${plugTop.y}`;
    svg.querySelectorAll('[data-lead]').forEach(p => p.setAttribute('d', path));
    svg.querySelector('[data-plug]').setAttribute('transform', `translate(${x} ${y}) rotate(${jack.angle})`);
  }

  function scheduleCable() {
    if (!frame && mounted) frame = requestAnimationFrame(fitCable);
  }

  function mount() {
    if (mounted || !media.matches) return;
    mounted = true;
    document.documentElement.classList.add('desk-active');
    scene.innerHTML = `
      <div class="desk-world">
        <picture class="desk-base">
          <source type="image/webp" srcset="${asset('desk-1280.webp')} 1280w, ${asset('desk-1920.webp')} 1920w, ${asset('desk-2560.webp')} 2560w" sizes="(min-aspect-ratio: 16/9) 100vw, 177.778vh">
          <img src="${asset('desk-1920.jpg')}" srcset="${asset('desk-1280.jpg')} 1280w, ${asset('desk-1920.jpg')} 1920w, ${asset('desk-2560.jpg')} 2560w" sizes="(min-aspect-ratio: 16/9) 100vw, 177.778vh" width="2560" height="1440" alt="" decoding="async" fetchpriority="high" draggable="false">
        </picture>
        <div class="desk-prop desk-paper desk-press-q">${picture('press-q', 480, 631)}</div>
        <div class="desk-prop desk-paper desk-press-express">${picture('press-express', 480, 341)}</div>
        <div class="desk-prop desk-paper desk-booklet">${picture('cover', 600, 600)}</div>
        <div class="desk-prop desk-cd">${picture('cover', 600, 600)}<span class="desk-cd-title">Liam Dullaghan · Demos &amp; Outtakes</span></div>
        <figure class="desk-prop desk-paper desk-print desk-print-back">${picture('studio-1', 640, 425)}</figure>
        <figure class="desk-prop desk-paper desk-print desk-print-one">${picture('studio-2', 640, 425)}<figcaption>Making History · the sessions, 2007–09</figcaption></figure>
        <figure class="desk-prop desk-paper desk-print desk-print-two">${picture('studio-6', 640, 425)}<figcaption>The Making History sessions · 2007–09</figcaption></figure>
        <div class="desk-prop desk-paper desk-ticket">
          <small>LIAM DULLAGHAN</small><strong>Making History</strong><small>15TH ANNIVERSARY SHOW</small>
          <small class="desk-ticket-date">SUNDAY 20 DECEMBER 2026</small><small>UPSTAIRS AT V AND B · NORTHAMPTON</small>
          <span class="desk-ticket-stamp">SOLD<br>OUT</span>
        </div>
        <svg class="desk-cable" viewBox="0 0 2560 1440" aria-hidden="true" focusable="false">
          <defs>
            <filter id="desk-cord-shadow" x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur in="SourceAlpha" stdDeviation="7" result="soft"/>
              <feOffset in="soft" dx="-16" dy="6" result="soft-offset"/>
              <feFlood flood-color="#3c2a16" flood-opacity=".22"/>
              <feComposite in2="soft-offset" operator="in" result="soft-shadow"/>
              <feGaussianBlur in="SourceAlpha" stdDeviation="2" result="tight"/>
              <feOffset in="tight" dx="-3" dy="4" result="tight-offset"/>
              <feFlood flood-color="#3c2a16" flood-opacity=".4"/>
              <feComposite in2="tight-offset" operator="in" result="tight-shadow"/>
              <feMerge><feMergeNode in="soft-shadow"/><feMergeNode in="tight-shadow"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
            <linearGradient id="desk-plug" x1="0" x2="1"><stop stop-color="#d9ccb6"/><stop offset=".22" stop-color="#f5eee2"/><stop offset=".52" stop-color="#fffbf3"/><stop offset=".8" stop-color="#f1e8d9"/><stop offset="1" stop-color="#cdbfa8"/></linearGradient>
          </defs>
          <g filter="url(#desk-cord-shadow)">
            <path data-lead fill="none" stroke="#d7b98f" stroke-width="6.5" stroke-linecap="round"/>
            <path data-lead fill="none" stroke="#fbe8c9" stroke-width="4.2" stroke-linecap="round"/>
            <g data-plug>
              <path d="M-6.6-44 L6.6-44 L3.6-58 L-3.6-58 Z" fill="url(#desk-plug)" stroke="#cbbda5" stroke-width=".7"/>
              <rect x="-10" y="-45" width="20" height="44.5" rx="4.6" fill="url(#desk-plug)" stroke="#c6b8a0" stroke-width=".8"/>
              <path d="M-9.4-3.2H9.4" stroke="#d6c9b2" stroke-width="1.2"/>
            </g>
          </g>
        </svg>
      </div>`;
    world = scene.querySelector('.desk-world');
    svg = scene.querySelector('.desk-cable');
    resizeObserver = new ResizeObserver(scheduleCable);
    resizeObserver.observe(device);
    resizeObserver.observe(world);
    addEventListener('resize', scheduleCable, {passive: true});
    scheduleCable();
  }

  function unmount() {
    if (!mounted) return;
    mounted = false;
    document.documentElement.classList.remove('desk-active');
    resizeObserver?.disconnect();
    removeEventListener('resize', scheduleCable);
    if (frame) cancelAnimationFrame(frame);
    frame = undefined;
    scene.replaceChildren();
  }

  media.addEventListener('change', () => media.matches ? mount() : unmount());
  mount();
})();

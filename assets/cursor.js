// A contextual caption follows the pointer on large image links only.
(() => {
  const mouse = matchMedia('(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference) and (forced-colors:none)');
  const label = document.createElement('span');
  label.className = 'cursor-action';
  label.setAttribute('aria-hidden', 'true');
  let frame, x, y, active;
  function place() {
    frame = 0;
    label.style.transform = 'translate3d(' + (x + (x > innerWidth - 123 ? -110 : 19)) +
      'px,' + (y + (y > innerHeight - 60 ? -40 : 21)) + 'px,0)';
    label.classList.add('on');
  }
  function hide() {
    if (!active) return;
    cancelAnimationFrame(frame);
    frame = 0;
    active = null;
    label.classList.remove('on');
  }
  function move(e) {
    if (e.pointerType !== 'mouse' || e.buttons) return hide();
    const target = e.target.closest('[data-pointer]');
    if (!target?.dataset.pointer) return hide();
    x = e.clientX;
    y = e.clientY;
    if (target !== active) {
      active = target;
      label.textContent = target.dataset.pointer;
    }
    if (!frame) frame = requestAnimationFrame(place);
  }
  let events;
  function setup() {
    if (events) events.abort();
    hide();
    label.remove();
    if (!mouse.matches) return;
    events = new AbortController();
    const options = {passive:true, signal:events.signal};
    document.body.append(label);
    document.addEventListener('pointermove',move,options);
    document.addEventListener('pointerleave',hide,options);
    for (const type of ['blur','scroll','pointerdown','keydown','dragstart','pagehide']) {
      window.addEventListener(type,hide,options);
    }
    document.addEventListener('visibilitychange',hide,options);
  }
  mouse.addEventListener('change',setup);
  setup();
})();

export function createDeck(app, reduce) {
  const keys = app.querySelector('#switches');
  const fader = app.querySelector('#fader');
  const gain = app.querySelector('#gain');
  const level = app.querySelector('#level');
  const speaker = app.querySelector('#speaker');
  const teeth = app.querySelector('#teeth');
  const ticks = Array.from({ length: 21 }, () => teeth.appendChild(document.createElement('i')));
  function follow(e) {
    const key = e.target.closest('button');
    if (!key) return;
    const dx = key.getBoundingClientRect().left - keys.getBoundingClientRect().left;
    keys.style.setProperty('--keyX', 'calc(' + dx + 'px - var(--cut)*.5)');
    keys.classList.add('over');
  }
  keys.addEventListener('pointerover', follow);
  keys.addEventListener('focusin', follow);
  keys.addEventListener('pointerleave', () => keys.classList.remove('over'));
  keys.addEventListener('focusout', () => keys.classList.remove('over'));
  const reset = () => keys.classList.remove('over');
  app.addEventListener('pointerdown', (e) => {
    if (reduce.matches || e.button) return;
    const item = e.target.closest('#transport button,#like,#tabs button,#path');
    if (item)
      item.animate([{ scale: '.84' }, { scale: '1.04', offset: 0.62 }, { scale: '1' }], {
        duration: 215,
        easing: 'cubic-bezier(.2,.78,.23,1)',
      });
  });
  function volume(amount) {
    gain.value = amount;
    level.textContent = String(amount);
    gain.setAttribute('aria-valuetext', amount + '%');
    fader.style.setProperty('--amount', amount + '%');
    ticks.forEach((tick, i) => tick.classList.toggle('live', i * 5 < amount));
    speaker.title = amount ? '静音' : '取消静音';
    speaker.setAttribute('aria-label', speaker.title);
    speaker.setAttribute('aria-pressed', String(!amount));
  }
  return { volume, reset };
}

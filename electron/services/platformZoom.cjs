const steps = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];

function zoom(contents, direction) {
  if (contents.isDestroyed()) return;
  // Chromium can restore a site's zoom on navigation. Read it for each command.
  const current = Math.round(contents.getZoomFactor() * 100);
  let next = 100;
  if (direction === 'in') next = steps.find(value => value > current);
  if (direction === 'out') next = steps.findLast(value => value < current);
  if (next !== undefined) contents.setZoomFactor(next / 100);
}

function shortcut(input) {
  if (input.type !== 'keyDown' || !input.control || input.alt || input.meta || input.isComposing) return;
  const { key, code } = input;
  if (key === '+' || key === '=' || code === 'NumpadAdd' || (!key && code === 'Equal')) return 'in';
  if (input.shift) return;
  if (key === '-' || code === 'NumpadSubtract' || (!key && code === 'Minus')) return 'out';
  // With Num Lock off the keypad's zero is Insert (Ctrl+Insert copies).
  if (key === '0' || (!key && (code === 'Digit0' || code === 'Numpad0'))) return 'reset';
}

function attachPlatformZoom(contents) {
  contents.on('before-input-event', (event, input) => {
    const direction = shortcut(input);
    if (!direction) return;
    event.preventDefault(); // Also suppress the host window's menu accelerator.
    zoom(contents, direction);
  });
  contents.on('zoom-changed', (event, direction) => {
    if (direction !== 'in' && direction !== 'out') return;
    event.preventDefault();
    zoom(contents, direction);
  });
  // Embedded webviews can receive a DOM wheel event without zoom-changed.
  contents.ipc?.on('platforms:wheelZoom', (event, direction) => {
    if (event.senderFrame !== contents.mainFrame) return;
    if (direction === 'in' || direction === 'out') zoom(contents, direction);
  });
}

function platformZoomItems(contents) {
  // Show shortcut hints without registering another handler on the window.
  const item = (label, accelerator, direction) => ({
    label, accelerator, registerAccelerator: false, click: () => zoom(contents, direction),
  });
  return [
    item('缩小', 'Ctrl+-', 'out'),
    item('实际大小（100%）', 'Ctrl+0', 'reset'),
    item('放大', 'Ctrl+Plus', 'in'),
  ];
}

module.exports = { attachPlatformZoom, platformZoomItems };

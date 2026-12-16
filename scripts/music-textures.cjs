// Run with electron scripts/music-textures.cjs only when changing the artwork.
// Both shapes are independent of the window, audio signal and album colours.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.disableHardwareAcceleration();
app.setPath('userData', fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'box-textures-')));
function render() {
  const { sin, cos } = Math,
    TAU = 2 * Math.PI;
  const clip = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function light() {
    const wash = document.createElement('canvas');
    const w = (wash.width = 1270),
      h = (wash.height = 800);
    const g = wash.getContext('2d'),
      pixels = g.createImageData(w, h),
      px = pixels.data;
    let seed = 17925;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const artSeed = 0.076;
    const bell = (x) => Math.exp(-x * x);
    // One persistent light map is colored from the two sleeves under the dial.
    for (let i = 0; i < w; i++) {
      const x = i / w;
      const ridge =
        0.311 - 0.12 * sin((x - 0.53) * 4.7) + 0.069 * cos((x - 0.2) * 8.8 + artSeed) + artSeed * 0.067;
      const crest = 0.39 - 0.1 * sin((x - 0.38) * 6.91 + artSeed) + 0.035 * cos((x - 0.3) * 11.4);
      const side = 0.09 + 0.125 * sin(x * 9.7 + 0.37);
      const span = 0.017 + 0.12 * (0.52 + 0.5 * cos(x * 13 + artSeed));
      const shape = bell((x - 0.76) / 0.25),
        m = bell((x - 0.808) / 0.236) + 0.57 * bell((x - 0.03) / 0.23);
      const glow =
        0.95 * bell((x - 0.664) / 0.092) +
        0.92 * bell((x - 0.996) / 0.159) +
        0.53 * bell((x - 0.135) / 0.143);
      const crop = 0.18 + 0.82 * clip(Math.abs(x - 0.367) * 4, 0, 1);
      for (let j = 0; j < h; j++) {
        const y = j / h,
          z = y - ridge;
        const fade = clip(1 - (y - 0.33) * 4, 0, 1);
        const body = bell(z / (z > 0 ? 0.084 : 0.157));
        const s1 = bell(z / (z > 0 ? 0.013 : 0.043));
        const s2 = bell((y - crest) / (y < crest ? 0.061 : 0.011));
        const turn = bell((y - side) / span);
        const heat = bell((y - 0.177) / 0.3) * shape;
        const band = (54 * body + 59 * s1 + 52 * bell((z + 0.002) / 0.004)) * glow;
        const gleam = (49 * s2 + 17 * turn) * m * crop;
        let v =
          7 + fade * (52 * heat + band * 1.48 + gleam * 1.52 + 58 * body * m + 7 * crop + 15 * shape);
        v += 8 * bell((x - 0.51) / 0.33) * bell((y - 0.63) / 0.29);
        const grain = (rnd() + rnd() - 1) * (4.8 + 0.091 * v);
        const n = 4 * (i + j * w);
        px[n] = px[n + 1] = px[n + 2] = v + grain;
        px[n + 3] = 255;
      }
    }
    g.putImageData(pixels, 0, 0);
    return wash.toDataURL('image/webp', 0.94);
  }
  function mask(size) {
    const aperture = document.createElement('canvas');
    aperture.width = aperture.height = size;
    const g = aperture.getContext('2d', { willReadFrequently: true });
    const cells = Math.round(size / 5.05);
    const pitch = size / cells;
    let seed = 3221;
    g.save();
    g.translate(size * 0.57, size * 0.33);
    g.rotate(-0.104);
    for (let j = -Math.ceil(0.39 * cells); j < Math.ceil(0.72 * cells); j++) {
      g.beginPath();
      for (let i = -Math.ceil(0.64 * cells); i < Math.ceil(0.53 * cells); i++) {
        const a = i / cells,
          b = j / cells,
          m = Math.sqrt(a * a * 4.2 + b * b * 5);
        const r = clip(0.583 - 0.345 * m, 0, 0.58) * pitch;
        seed = (seed * 48271) % 2147483647;
        const x = pitch * (i + 0.5 * (j & 1)) + (seed / 2147483647 - 0.5) * m * m * 0.75 * pitch,
          y = pitch * j;
        g.moveTo(x + r, y);
        g.arc(x, y, r, 0, TAU);
      }
      g.fill();
    }
    g.restore();
    const alpha = g.createRadialGradient(
      0.57 * size,
      0.33 * size,
      0,
      0.57 * size,
      0.33 * size,
      size * 0.58,
    );
    alpha.addColorStop(0, '#fff');
    alpha.addColorStop(0.37, '#fffffff8');
    alpha.addColorStop(0.73, '#ffffff88');
    alpha.addColorStop(1, '#ffffff00');
    g.globalCompositeOperation = 'destination-in';
    g.fillStyle = alpha;
    g.fillRect(0, 0, size, size);

    return aperture.toDataURL();
  }
  return { 'wash.webp': light(), 'aperture.png': mask(1140) };
}
app
  .whenReady()
  .then(async () => {
    const window = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, offscreen: true },
    });
    await window.loadURL('about:blank');
    const files = await window.webContents.executeJavaScript('(' + render.toString() + ')()');
    for (const [name, url] of Object.entries(files)) {
      fs.writeFileSync(
        path.join(__dirname, '../src/modules/music/flow', name),
        Buffer.from(url.split(',')[1], 'base64'),
      );
    }
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

// Font stacks and layout limits adapted from Nemu Read's normalizeSettings.
export const fonts = {
  system: ['默认字体','inherit'],
  serif: ['宋体','"Songti SC", SimSun, Georgia, serif'],
  kai: ['楷体','"Kaiti SC", KaiTi, STKaiti, serif'],
  hei: ['黑体','"Microsoft YaHei", "PingFang SC", "Heiti SC", sans-serif'],
};

export function readingLayout(raw) {
  return {
    family:Object.hasOwn(fonts,raw?.family) ? raw.family : 'system',
    para:[0,8,16,24].includes(raw?.para) ? raw.para : 16,
    width:[520,660,760,880].includes(raw?.width) ? raw.width : 0,
  };
}

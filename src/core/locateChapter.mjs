export function locateChapter(chapters, context) {
  if (!context || !chapters?.length) return 0;
  const index = context.chapterIndex ?? 0;
  if (!context.episodeName) return chapters[index] ? index : -1;
  if (chapters[index]?.name === context.episodeName) return index;
  const matches = chapters.map((c,i) => c.name === context.episodeName ? i : -1).filter(i => i >= 0);
  return matches.length === 1 ? matches[0] : -1;
}

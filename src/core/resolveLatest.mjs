// A superseded track must never replace the new track, even on rejection.
export async function resolveLatest(request, resolve, publish) {
  const ticket = ++request.current;
  let result;
  try {
    const response = await resolve();
    result = response?.ok ? response : { ok: false, reason: response?.reason || '暂无可播直链' };
  } catch (error) {
    result = { ok: false, reason: error?.message || '音频加载失败' };
  }
  if (ticket === request.current) publish(result);
}

import React, { Suspense, lazy } from 'react';

const components = new WeakMap();
function entryFor(module, retry = false) {
  // React.lazy still suspends once for a resolved import on its first render.
  const ready = module.load.peek?.();
  if (ready) return ready.default;
  if (retry || !components.has(module)) components.set(module, lazy(module.load));
  return components.get(module);
}

export default class ModuleHost extends React.Component {
  state = { failed: false, Entry: entryFor(this.props.module) };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error('模块加载或渲染失败', this.props.module.id, error);
  }

  render() {
    const { module, services, onHome } = this.props;
    const { Entry, failed } = this.state;
    if (failed) return (
      <section role="alert" className="p-12 text-center space-x-4">
        <span>{module.name}暂时无法打开</span>
        <button className="underline" onClick={() => this.setState({ failed: false, Entry: entryFor(module, true) })}>重试</button>
        <button className="underline" onClick={onHome}>返回首页</button>
      </section>
    );
    return (
      <Suspense fallback={<div role="status" className="il-opening p-12 text-center">正在打开{module.name}…</div>}>
        {module.kind === 'web' ? <Entry manifest={module} /> : <Entry {...services} />}
      </Suspense>
    );
  }
}

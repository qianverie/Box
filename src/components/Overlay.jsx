import React, { useLayoutEffect, useRef } from 'react';

// A native modal keeps focus and pointer events out of the player underneath.
export default function Overlay({ label, onClose, children, variant }) {
  const dialog = useRef(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    el.showModal();
    const initial = el.querySelector('[data-first-focus]');
    initial?.focus({ preventScroll:true });
    initial?.select?.();
    return () => el.close();
  }, []);
  return <dialog ref={dialog} aria-label={label} className={'il-overlay anim-modal ' + variant}
    onKeyDown={e => e.stopPropagation()}
    onKeyUp={e => e.stopPropagation()}
    onCancel={e => { e.preventDefault(); onClose(); }}
    onClick={e => {
      if (e.target !== dialog.current) return;
      const r = dialog.current.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose();
    }}>
    {children}
  </dialog>;
}

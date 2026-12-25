import { type RefObject, useEffect } from 'react';

/** Give the editor time to render the day before looking for the block. */
const RENDER_DELAY_MS = 120;
const FLASH_MS = 2600;
/** Upper bound for waiting on screenshots above the target. */
const IMAGE_WAIT_MS = 4000;

const imageSettled = (img: HTMLImageElement) =>
  new Promise((resolve) => {
    img.addEventListener('load', resolve, { once: true });
    img.addEventListener('error', resolve, { once: true });
  });

/** Scrolls to a block inside `root` and highlights it briefly; returns the block's element. */
export function flashBlock(
  root: ParentNode | null,
  blockId: string,
  scrollTo: ScrollLogicalPosition = 'center',
): Element | null {
  const el = root?.querySelector(`[data-id="${CSS.escape(blockId)}"]`) ?? null;
  if (!el) return null;
  el.scrollIntoView({ block: scrollTo });
  el.classList.add('lp-flash');
  window.setTimeout(() => el.classList.remove('lp-flash'), FLASH_MS);
  return el;
}

/** Scrolls to and briefly highlights a block, when a link from search, topics or questions names one. */
export function useJumpToBlock(root: RefObject<HTMLElement | null>, blockId: string | undefined): void {
  useEffect(() => {
    if (!blockId) return;
    let userMoved = false;
    const stop = () => {
      userMoved = true;
    };
    const find = () => root.current?.querySelector(`[data-id="${CSS.escape(blockId)}"]`);
    const timer = window.setTimeout(async () => {
      if (!flashBlock(root.current, blockId)) return;
      // screenshots above the target load later and push it down: scroll again once they are in,
      // unless the user has started to scroll or type in the meantime
      const pending = [...(root.current?.querySelectorAll('img') ?? [])].filter((img) => !img.complete);
      await Promise.race([
        Promise.all(pending.map(imageSettled)),
        new Promise((resolve) => setTimeout(resolve, IMAGE_WAIT_MS)),
      ]);
      if (!userMoved) find()?.scrollIntoView({ block: 'center' });
    }, RENDER_DELAY_MS);
    window.addEventListener('wheel', stop, { once: true });
    window.addEventListener('touchmove', stop, { once: true });
    window.addEventListener('keydown', stop, { once: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchmove', stop);
      window.removeEventListener('keydown', stop);
    };
  }, [root, blockId]);
}

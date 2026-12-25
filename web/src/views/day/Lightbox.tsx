import { useEffect, useRef, useState } from 'react';
import { MarkOverlay } from '../../components/Marks.tsx';

export type LightboxImage = { src: string; alt: string; marks: string };

export function Lightbox({ src, alt, marks, onClose }: LightboxImage & { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [original, setOriginal] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    // a click on the backdrop closes; Escape and the button do the same for keyboard and screen reader users
    // biome-ignore lint/a11y/useKeyWithClickEvents: <dialog> handles Escape itself
    <dialog
      ref={ref}
      className="lp-lightbox"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label="Bild"
    >
      <div className="lp-marked">
        <img src={src} alt={alt} />
        <MarkOverlay value={marks} hidden={original} />
      </div>
      <div className="lp-lightbox__actions">
        {marks && (
          <button type="button" className="lp-btn" aria-pressed={original} onClick={() => setOriginal(!original)}>
            Original
          </button>
        )}
        <button type="button" className="lp-btn" onClick={onClose} autoFocus>
          Schließen
        </button>
      </div>
    </dialog>
  );
}

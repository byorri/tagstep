// The markings of an image block, drawn over the picture. The picture itself stays unchanged.
import { annotationsSvg, annotationTexts, parseAnnotations, VIEW_W, viewHeight } from '../../../shared/annotations.ts';

/** what a screen reader hears for the markings; text labels are the part with meaning */
export function marksLabel(value: unknown): string | null {
  const texts = annotationTexts(value);
  return texts.length ? `Markierungen: ${texts.join(', ')}` : null;
}

export function MarkOverlay({ value, hidden }: { value: unknown; hidden?: boolean }) {
  const a = parseAnnotations(value);
  if (!a) return null;
  const label = marksLabel(value);
  return (
    <svg
      className="lp-marks"
      viewBox={`0 0 ${VIEW_W} ${viewHeight(a.aspect)}`}
      role={label ? 'img' : undefined}
      aria-label={label ?? undefined}
      aria-hidden={label ? undefined : true}
      visibility={hidden ? 'hidden' : undefined}
      // markup from shared/annotations.ts: fixed colours, checked numbers, escaped text
      // biome-ignore lint/security/noDangerouslySetInnerHtml: see above
      dangerouslySetInnerHTML={{ __html: annotationsSvg(a) }}
    />
  );
}

/** The same overlay for the editor's image block, which BlockNote draws without React. */
export function marksElement(value: unknown): SVGSVGElement | null {
  const a = parseAnnotations(value);
  if (!a) return null;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'lp-marks');
  svg.setAttribute('viewBox', `0 0 ${VIEW_W} ${viewHeight(a.aspect)}`);
  const label = marksLabel(value);
  if (label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
  } else svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = annotationsSvg(a);
  return svg;
}
